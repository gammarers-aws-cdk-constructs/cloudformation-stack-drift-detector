/**
 * Builds compact SNS payloads for drift and detection-failure notifications.
 * These helpers do not call AWS APIs.
 */

import type { PropertyDifference, StackResourceDrift } from '@aws-sdk/client-cloudformation';

/** SNS Publish message size limit, in bytes. */
export const SNS_MESSAGE_MAX_BYTES = 262_144;
/** SNS Publish subject max length. */
export const SNS_SUBJECT_MAX_LENGTH = 100;
/** Maximum drifted resources included in one SNS notification. */
export const MAX_NOTIFIED_DRIFTED_RESOURCES = 50;
/** Maximum property differences included for one drifted resource. */
export const MAX_DIFFERENCES_PER_RESOURCE = 20;
/** Maximum property-path length included in a difference summary. */
export const MAX_DIFFERENCE_PATH_LENGTH = 256;

/** JSON keys used as SNS message attributes. */
export const SNS_MESSAGE_ATTRIBUTE = Object.freeze({
  STACK_NAME: 'stackName',
  DRIFT_STATUS: 'driftStatus',
  ACCOUNT: 'account',
  REGION: 'region',
} as const);

/** Notification `type` values written to the SNS default payload. */
export const NOTIFICATION_TYPE = Object.freeze({
  DRIFT: 'drift',
  FAILURE: 'failure',
} as const);

/** Drift status written to failure-notification attributes. */
export const FAILURE_DRIFT_STATUS = 'DETECTION_FAILED';

const CONSOLE_HOST = Object.freeze({
  'aws': 'console.aws.amazon.com',
  'aws-cn': 'console.amazonaws.cn',
  'aws-us-gov': 'console.amazonaws-us-gov.com',
} as const);

const DEFAULT_CONSOLE_HOST = CONSOLE_HOST.aws;
const LOG_TOKEN_STACK_DRIFT_DETAILS = 'StackDriftDetails';

/** Account, region, and partition parsed from an ARN. */
export interface AwsArnParts {
  /** ARN partition, such as `aws`. */
  readonly partition: string;
  /** Region segment of the ARN. */
  readonly region: string;
  /** Account ID segment of the ARN. */
  readonly account: string;
}

/** One property difference without expected or actual values. */
export interface DriftDifferenceSummary {
  /** Property path from the drift record. */
  readonly path: string;
  /** Difference type, such as `NOT_EQUAL`. */
  readonly kind: string;
}

/** Drifted resource fields published to SNS. */
export interface DriftedResourceSummary {
  /** Template logical ID. */
  readonly logicalId: string;
  /** CloudFormation resource type. */
  readonly type: string;
  /** Resource drift status. */
  readonly status: string;
  /** Property-difference summaries, without values. */
  readonly differences: readonly DriftDifferenceSummary[];
  /** Differences omitted after {@link MAX_DIFFERENCES_PER_RESOURCE}. */
  readonly omittedDifferenceCount: number;
}

/** Compact drift notification published as the SNS `default` payload. */
export interface DriftNotificationPayload {
  /** Discriminator for drift notifications. */
  readonly type: typeof NOTIFICATION_TYPE.DRIFT;
  /** Stack name. */
  readonly stackName: string;
  /** Stack ID when detection returned one. */
  readonly stackId: string | undefined;
  /** Stack drift status, usually `DRIFTED`. */
  readonly stackDriftStatus: string | undefined;
  /** Detection completion time in ISO 8601. */
  readonly detectedAt: string;
  /** Console URL for the stack or the stacks list. */
  readonly consoleURL: string;
  /** Account that owns the notification topic. */
  readonly account: string;
  /** Region of the notification topic. */
  readonly region: string;
  /** Drifted resources found for the stack, including omitted ones. */
  readonly driftedResourceCount: number;
  /** Resources omitted to stay within the SNS size limit. */
  readonly omittedResourceCount: number;
  /** Summaries of drifted resources included in this notification. */
  readonly driftedResources: readonly DriftedResourceSummary[];
}

/** Compact failure notification published as the SNS `default` payload. */
export interface FailureNotificationPayload {
  /** Discriminator for failure notifications. */
  readonly type: typeof NOTIFICATION_TYPE.FAILURE;
  /** Stack name. */
  readonly stackName: string;
  /** Stack ID when a status check returned one. */
  readonly stackId: string | undefined;
  /** Failure time in ISO 8601. */
  readonly detectedAt: string;
  /** Console URL for the stack or the stacks list. */
  readonly consoleURL: string;
  /** Account that owns the notification topic. */
  readonly account: string;
  /** Region of the notification topic. */
  readonly region: string;
  /** Failure message recorded for the stack. */
  readonly reason: string;
}

/** SNS Publish fields derived from a compact payload. */
export interface SnsNotificationMessage {
  /** Subject truncated to {@link SNS_SUBJECT_MAX_LENGTH}. */
  readonly subject: string;
  /** `MessageStructure: json` body with `default` and `email` keys. */
  readonly message: string;
  /** Email body copied from the JSON envelope. */
  readonly email: string;
}

/** Inputs used to build a drift notification. */
export interface DriftNotificationInput {
  /** Stack name. */
  readonly stackName: string;
  /** Stack ID when detection returned one. */
  readonly stackId: string | undefined;
  /** Stack drift status. */
  readonly stackDriftStatus: string | undefined;
  /** Detection completion time in ISO 8601. */
  readonly detectedAt: string;
  /** SNS topic ARN used to resolve account, region, and partition. */
  readonly topicArn: string;
  /** Summaries of every drifted resource, before SNS size limits. */
  readonly driftedResources: readonly DriftedResourceSummary[];
}

/** Inputs used to build a failure notification. */
export interface FailureNotificationInput {
  /** Stack name. */
  readonly stackName: string;
  /** Stack ID when a status check returned one. */
  readonly stackId: string | undefined;
  /** Failure time in ISO 8601. */
  readonly detectedAt: string;
  /** SNS topic ARN used to resolve account, region, and partition. */
  readonly topicArn: string;
  /** Failure message recorded for the stack. */
  readonly reason: string;
}

/**
 * Parses partition, region, and account from an ARN.
 *
 * @param arn - ARN in `arn:partition:service:region:account:...` form.
 * @returns Partition, region, and account.
 * @throws When the ARN does not contain those segments.
 */
export const parseArnParts = (arn: string): AwsArnParts => {
  const parts = arn.split(':');
  const partition = parts[1];
  const region = parts[3];
  const account = parts[4];
  if (parts[0] !== 'arn' || !partition || !region || !account) {
    throw new Error(`Unable to parse account and region from ARN: ${arn}`);
  }
  return { partition, region, account };
};

/**
 * Builds a CloudFormation console URL for a stack, or the stacks list when the stack ID is missing.
 *
 * @param parts - Partition, region, and account from an ARN.
 * @param stackId - Stack ID to open, or undefined for the stacks list.
 * @returns Console URL.
 */
export const buildConsoleURL = (parts: AwsArnParts, stackId: string | undefined): string => {
  const host = consoleHost(parts.partition);
  const base = `https://${host}/cloudformation/home?region=${parts.region}`;
  if (!stackId) {
    return `${base}#/stacks`;
  }
  return `${base}#/stacks/stackinfo?stackId=${encodeURIComponent(stackId)}`;
};

const consoleHost = (partition: string): string => {
  if (partition === 'aws-cn') {
    return CONSOLE_HOST['aws-cn'];
  }
  if (partition === 'aws-us-gov') {
    return CONSOLE_HOST['aws-us-gov'];
  }
  return DEFAULT_CONSOLE_HOST;
};

const summarizeDifference = (difference: PropertyDifference): DriftDifferenceSummary => {
  const path = difference.PropertyPath ?? '';
  return {
    path: path.slice(0, MAX_DIFFERENCE_PATH_LENGTH),
    kind: difference.DifferenceType ?? '',
  };
};

/**
 * Summarizes one resource drift without expected or actual property values.
 *
 * @param drift - Resource drift returned by DescribeStackResourceDrifts.
 * @returns Logical ID, type, status, and difference summaries.
 */
export const summarizeDriftedResource = (drift: StackResourceDrift): DriftedResourceSummary => {
  const differences = (drift.PropertyDifferences ?? []).map(summarizeDifference);
  const included = differences.slice(0, MAX_DIFFERENCES_PER_RESOURCE);
  return {
    logicalId: drift.LogicalResourceId ?? '',
    type: drift.ResourceType ?? '',
    status: drift.StackResourceDriftStatus ?? '',
    differences: included,
    omittedDifferenceCount: differences.length - included.length,
  };
};

/**
 * Summarizes every drifted resource for logging and later SNS fitting.
 *
 * @param drifts - Resource drifts returned by DescribeStackResourceDrifts.
 * @returns Summaries in the same order.
 */
export const summarizeDriftedResources = (
  drifts: readonly StackResourceDrift[],
): DriftedResourceSummary[] => {
  return drifts.map(summarizeDriftedResource);
};

const driftEmailText = (payload: DriftNotificationPayload): string => {
  const resourceLines = payload.driftedResources.map((resource) => {
    const differenceText = resource.differences
      .map((difference) => `${difference.path} ${difference.kind}`.trim())
      .join(', ');
    const omitted = resource.omittedDifferenceCount > 0
      ? ` (+${resource.omittedDifferenceCount} more differences)`
      : '';
    if (differenceText === '') {
      return `- ${resource.logicalId} (${resource.type}) ${resource.status}${omitted}`;
    }
    return `- ${resource.logicalId} (${resource.type}) ${resource.status}: ${differenceText}${omitted}`;
  });
  const omittedResources = payload.omittedResourceCount > 0
    ? [`Omitted resources: ${payload.omittedResourceCount}`]
    : [];
  return [
    'Stack drift detected',
    `Stack: ${payload.stackName}`,
    `Stack ID: ${payload.stackId ?? 'unknown'}`,
    `Status: ${payload.stackDriftStatus ?? 'unknown'}`,
    `Detected at: ${payload.detectedAt}`,
    `Account: ${payload.account}`,
    `Region: ${payload.region}`,
    `Console: ${payload.consoleURL}`,
    `Drifted resources: ${payload.driftedResourceCount}`,
    ...resourceLines,
    ...omittedResources,
  ].join('\n');
};

const failureEmailText = (payload: FailureNotificationPayload): string => {
  return [
    'Stack drift detection failed',
    `Stack: ${payload.stackName}`,
    `Stack ID: ${payload.stackId ?? 'unknown'}`,
    `Detected at: ${payload.detectedAt}`,
    `Account: ${payload.account}`,
    `Region: ${payload.region}`,
    `Console: ${payload.consoleURL}`,
    `Reason: ${payload.reason}`,
  ].join('\n');
};

const encodeSnsJSONMessage = (payload: DriftNotificationPayload | FailureNotificationPayload, email: string): string => {
  return JSON.stringify({
    default: JSON.stringify(payload),
    email,
  });
};

const messageByteLength = (message: string): number => {
  return Buffer.byteLength(message, 'utf8');
};

const truncateSubject = (subject: string): string => {
  return subject.slice(0, SNS_SUBJECT_MAX_LENGTH);
};

const buildDriftPayload = (
  input: DriftNotificationInput,
  driftedResources: readonly DriftedResourceSummary[],
  omittedResourceCount: number,
): DriftNotificationPayload => {
  const parts = parseArnParts(input.topicArn);
  return {
    type: NOTIFICATION_TYPE.DRIFT,
    stackName: input.stackName,
    stackId: input.stackId,
    stackDriftStatus: input.stackDriftStatus,
    detectedAt: input.detectedAt,
    consoleURL: buildConsoleURL(parts, input.stackId),
    account: parts.account,
    region: parts.region,
    driftedResourceCount: input.driftedResources.length,
    omittedResourceCount,
    driftedResources,
  };
};

/**
 * Builds a drift SNS message that stays within {@link SNS_MESSAGE_MAX_BYTES}.
 * Resources beyond {@link MAX_NOTIFIED_DRIFTED_RESOURCES} are omitted first, then more are dropped until the message fits.
 *
 * @param input - Stack identity, detection time, topic ARN, and resource summaries.
 * @returns Subject, JSON envelope, and email body.
 */
export const buildDriftNotification = (input: DriftNotificationInput): SnsNotificationMessage => {
  const capped = input.driftedResources.slice(0, MAX_NOTIFIED_DRIFTED_RESOURCES);
  let omittedResourceCount = input.driftedResources.length - capped.length;
  let included = capped;

  const render = (): SnsNotificationMessage => {
    const payload = buildDriftPayload(input, included, omittedResourceCount);
    const email = driftEmailText(payload);
    return {
      subject: truncateSubject(`Stack drift detected: ${input.stackName}`),
      message: encodeSnsJSONMessage(payload, email),
      email,
    };
  };

  let notification = render();
  while (messageByteLength(notification.message) > SNS_MESSAGE_MAX_BYTES && included.length > 0) {
    included = included.slice(0, -1);
    omittedResourceCount += 1;
    notification = render();
  }
  return notification;
};

/**
 * Builds a failure SNS message with stack identity, time, and console URL.
 *
 * @param input - Stack identity, failure time, topic ARN, and reason.
 * @returns Subject, JSON envelope, and email body.
 */
export const buildFailureNotification = (input: FailureNotificationInput): SnsNotificationMessage => {
  const parts = parseArnParts(input.topicArn);
  const payload: FailureNotificationPayload = {
    type: NOTIFICATION_TYPE.FAILURE,
    stackName: input.stackName,
    stackId: input.stackId,
    detectedAt: input.detectedAt,
    consoleURL: buildConsoleURL(parts, input.stackId),
    account: parts.account,
    region: parts.region,
    reason: input.reason,
  };
  const email = failureEmailText(payload);
  return {
    subject: truncateSubject(`Stack drift detection failed: ${input.stackName}`),
    message: encodeSnsJSONMessage(payload, email),
    email,
  };
};

/**
 * Writes full resource-drift records to the function log.
 *
 * @param stackName - Stack whose resources drifted.
 * @param stackId - Stack ID when detection returned one.
 * @param driftedResources - Full DescribeStackResourceDrifts records.
 */
export const logDriftDetails = (
  stackName: string,
  stackId: string | undefined,
  driftedResources: readonly StackResourceDrift[],
): void => {
  console.info(LOG_TOKEN_STACK_DRIFT_DETAILS, {
    stackName,
    stackId,
    driftedResources,
  });
};

/**
 * Builds SNS String attributes used for subscription filters.
 *
 * @param stackName - Stack name.
 * @param driftStatus - `DRIFTED` or {@link FAILURE_DRIFT_STATUS}.
 * @param topicArn - SNS topic ARN used to resolve account and region.
 * @returns Message attribute map for Publish.
 */
export const buildSnsMessageAttributes = (
  stackName: string,
  driftStatus: string,
  topicArn: string,
): Record<string, { DataType: 'String'; StringValue: string }> => {
  const parts = parseArnParts(topicArn);
  return {
    [SNS_MESSAGE_ATTRIBUTE.STACK_NAME]: { DataType: 'String', StringValue: stackName },
    [SNS_MESSAGE_ATTRIBUTE.DRIFT_STATUS]: { DataType: 'String', StringValue: driftStatus },
    [SNS_MESSAGE_ATTRIBUTE.ACCOUNT]: { DataType: 'String', StringValue: parts.account },
    [SNS_MESSAGE_ATTRIBUTE.REGION]: { DataType: 'String', StringValue: parts.region },
  };
};
