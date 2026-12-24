import type { StackResourceDrift } from '@aws-sdk/client-cloudformation';
import {
  FAILURE_DRIFT_STATUS,
  MAX_DIFFERENCE_PATH_LENGTH,
  MAX_DIFFERENCES_PER_RESOURCE,
  MAX_NOTIFIED_DRIFTED_RESOURCES,
  NOTIFICATION_TYPE,
  SNS_MESSAGE_ATTRIBUTE,
  SNS_MESSAGE_MAX_BYTES,
  SNS_SUBJECT_MAX_LENGTH,
  buildConsoleURL,
  buildDriftNotification,
  buildFailureNotification,
  buildRunFailureNotification,
  buildSnsMessageAttributes,
  buildSummaryNotification,
  logDriftDetails,
  parseArnParts,
  summarizeDriftedResource,
  summarizeDriftedResources,
  type DriftedResourceSummary,
} from '../src/funcs/core/detector-notification';

const TOPIC_ARN = 'arn:aws:sns:us-east-1:123456789012:drift-topic';
const STACK_ID = 'arn:aws:cloudformation:us-east-1:123456789012:stack/PlainStack/abc-123';
const DETECTED_AT = '2026-12-24T01:00:00.000Z';

const parseDefaultPayload = (message: string): Record<string, unknown> => {
  const envelope = JSON.parse(message) as { default: string };
  return JSON.parse(envelope.default) as Record<string, unknown>;
};

const createSummary = (logicalId: string, pathLength: number, differenceCount: number): DriftedResourceSummary => {
  return {
    logicalId,
    type: 'AWS::S3::Bucket',
    status: 'MODIFIED',
    differences: Array.from({ length: differenceCount }, (_, index) => ({
      path: `${'p'.repeat(pathLength)}${index}`,
      kind: 'NOT_EQUAL',
    })),
    omittedDifferenceCount: 0,
  };
};

describe('parseArnParts', () => {
  it('reads partition, region, and account', () => {
    expect(parseArnParts(TOPIC_ARN)).toEqual({
      partition: 'aws',
      region: 'us-east-1',
      account: '123456789012',
    });
  });

  it.each([
    'not-an-arn',
    'arn:aws:sns',
    'arn::sns:us-east-1:123456789012:topic',
    'arn:aws:sns::123456789012:topic',
    'arn:aws:sns:us-east-1::topic',
  ])('throws when the ARN is %s', (arn) => {
    expect(() => parseArnParts(arn)).toThrow(`Unable to parse account and region from ARN: ${arn}`);
  });
});

describe('buildConsoleURL', () => {
  it.each([
    {
      partition: 'aws',
      host: 'console.aws.amazon.com',
    },
    {
      partition: 'aws-cn',
      host: 'console.amazonaws.cn',
    },
    {
      partition: 'aws-us-gov',
      host: 'console.amazonaws-us-gov.com',
    },
    {
      partition: 'aws-iso',
      host: 'console.aws.amazon.com',
    },
  ])('uses $host for partition $partition', ({ partition, host }) => {
    expect(buildConsoleURL({
      partition,
      region: 'us-east-1',
      account: '123456789012',
    }, STACK_ID)).toBe(
      `https://${host}/cloudformation/home?region=us-east-1#/stacks/stackinfo?stackId=${encodeURIComponent(STACK_ID)}`,
    );
  });

  it('opens the stacks list when the stack ID is missing', () => {
    expect(buildConsoleURL({
      partition: 'aws',
      region: 'us-east-1',
      account: '123456789012',
    }, undefined)).toBe('https://console.aws.amazon.com/cloudformation/home?region=us-east-1#/stacks');
  });
});

describe('summarizeDriftedResource', () => {
  it('keeps identity and difference paths without values', () => {
    const drift: StackResourceDrift = {
      StackId: STACK_ID,
      LogicalResourceId: 'Bucket',
      ResourceType: 'AWS::S3::Bucket',
      StackResourceDriftStatus: 'MODIFIED',
      Timestamp: new Date(DETECTED_AT),
      ExpectedProperties: '{"secret":"no"}',
      ActualProperties: '{"secret":"yes"}',
      PropertyDifferences: [{
        PropertyPath: '/Tags/0/Value',
        ExpectedValue: 'no',
        ActualValue: 'yes',
        DifferenceType: 'NOT_EQUAL',
      }],
    };

    expect(summarizeDriftedResource(drift)).toEqual({
      logicalId: 'Bucket',
      type: 'AWS::S3::Bucket',
      status: 'MODIFIED',
      differences: [{ path: '/Tags/0/Value', kind: 'NOT_EQUAL' }],
      omittedDifferenceCount: 0,
    });
  });

  it('uses empty strings when drift fields are missing', () => {
    // StackResourceDrift requires StackId, LogicalResourceId, ResourceType, StackResourceDriftStatus, and Timestamp.
    // Missing fields are passed to lock the summary fallback for incomplete drift records.
    const drift = {
      StackId: undefined,
      LogicalResourceId: undefined,
      ResourceType: undefined,
      StackResourceDriftStatus: undefined,
      Timestamp: undefined,
    } as StackResourceDrift;

    expect(summarizeDriftedResource(drift)).toEqual({
      logicalId: '',
      type: '',
      status: '',
      differences: [],
      omittedDifferenceCount: 0,
    });
  });

  it('truncates long paths and omits extra differences', () => {
    const longPath = `/${'a'.repeat(MAX_DIFFERENCE_PATH_LENGTH)}`;
    const drift: StackResourceDrift = {
      StackId: STACK_ID,
      LogicalResourceId: 'Bucket',
      ResourceType: 'AWS::S3::Bucket',
      StackResourceDriftStatus: 'MODIFIED',
      Timestamp: new Date(DETECTED_AT),
      PropertyDifferences: [
        {
          PropertyPath: undefined,
          DifferenceType: undefined,
          ExpectedValue: undefined,
          ActualValue: undefined,
        },
        {
          PropertyPath: longPath,
          DifferenceType: 'NOT_EQUAL',
          ExpectedValue: 'a',
          ActualValue: 'b',
        },
        ...Array.from({ length: MAX_DIFFERENCES_PER_RESOURCE - 1 }, (_, index) => ({
          PropertyPath: `/Extra/${index}`,
          ExpectedValue: 'a',
          ActualValue: 'b',
          DifferenceType: 'ADD' as const,
        })),
      ],
    };

    const summary = summarizeDriftedResource(drift);
    expect(summary.differences).toHaveLength(MAX_DIFFERENCES_PER_RESOURCE);
    expect(summary.differences[0]).toEqual({
      path: '',
      kind: '',
    });
    expect(summary.differences[1]).toEqual({
      path: longPath.slice(0, MAX_DIFFERENCE_PATH_LENGTH),
      kind: 'NOT_EQUAL',
    });
    expect(summary.omittedDifferenceCount).toBe(1);
  });
});

describe('summarizeDriftedResources', () => {
  it('summarizes each resource in order', () => {
    const drifts: StackResourceDrift[] = [
      {
        StackId: STACK_ID,
        LogicalResourceId: 'Bucket',
        ResourceType: 'AWS::S3::Bucket',
        StackResourceDriftStatus: 'MODIFIED',
        Timestamp: new Date(DETECTED_AT),
      },
      {
        StackId: STACK_ID,
        LogicalResourceId: 'Queue',
        ResourceType: 'AWS::SQS::Queue',
        StackResourceDriftStatus: 'DELETED',
        Timestamp: new Date(DETECTED_AT),
      },
    ];

    expect(summarizeDriftedResources(drifts).map((resource) => resource.logicalId)).toEqual(['Bucket', 'Queue']);
  });
});

describe('buildDriftNotification', () => {
  it('builds a compact default payload and email body', () => {
    const notification = buildDriftNotification({
      stackName: 'PlainStack',
      stackId: STACK_ID,
      stackDriftStatus: 'DRIFTED',
      detectedAt: DETECTED_AT,
      topicArn: TOPIC_ARN,
      driftedResources: [createSummary('Bucket', 4, 1)],
    });
    const payload = parseDefaultPayload(notification.message);

    expect(notification.subject).toBe('Stack drift detected: PlainStack');
    expect(payload).toEqual({
      type: NOTIFICATION_TYPE.DRIFT,
      stackName: 'PlainStack',
      stackId: STACK_ID,
      stackDriftStatus: 'DRIFTED',
      detectedAt: DETECTED_AT,
      consoleURL: buildConsoleURL(parseArnParts(TOPIC_ARN), STACK_ID),
      account: '123456789012',
      region: 'us-east-1',
      driftedResourceCount: 1,
      omittedResourceCount: 0,
      driftedResources: [createSummary('Bucket', 4, 1)],
    });
    expect(notification.email).toContain('Stack drift detected');
    expect(notification.email).toContain('Bucket (AWS::S3::Bucket) MODIFIED: pppp0 NOT_EQUAL');
    expect(notification.message).not.toContain('ExpectedValue');
  });

  it('truncates the subject and describes omitted differences', () => {
    const stackName = `Stack${'x'.repeat(SNS_SUBJECT_MAX_LENGTH)}`;
    const notification = buildDriftNotification({
      stackName,
      stackId: undefined,
      stackDriftStatus: undefined,
      detectedAt: DETECTED_AT,
      topicArn: TOPIC_ARN,
      driftedResources: [{
        logicalId: 'Bucket',
        type: 'AWS::S3::Bucket',
        status: 'DELETED',
        differences: [],
        omittedDifferenceCount: 2,
      }],
    });

    expect(notification.subject).toHaveLength(SNS_SUBJECT_MAX_LENGTH);
    expect(notification.email).toContain('Stack ID: unknown');
    expect(notification.email).toContain('Status: unknown');
    expect(notification.email).toContain('DELETED (+2 more differences)');
  });

  it('omits resources beyond the count cap', () => {
    const driftedResources = Array.from({ length: MAX_NOTIFIED_DRIFTED_RESOURCES + 1 }, (_, index) => {
      return createSummary(`Bucket${index}`, 1, 0);
    });
    const payload = parseDefaultPayload(buildDriftNotification({
      stackName: 'PlainStack',
      stackId: STACK_ID,
      stackDriftStatus: 'DRIFTED',
      detectedAt: DETECTED_AT,
      topicArn: TOPIC_ARN,
      driftedResources,
    }).message);

    expect(payload.driftedResourceCount).toBe(MAX_NOTIFIED_DRIFTED_RESOURCES + 1);
    expect(payload.omittedResourceCount).toBe(1);
    expect(payload.driftedResources).toHaveLength(MAX_NOTIFIED_DRIFTED_RESOURCES);
  });

  it('drops more resources until the SNS message fits', () => {
    const driftedResources = Array.from({ length: MAX_NOTIFIED_DRIFTED_RESOURCES }, (_, index) => {
      return createSummary(`Bucket${index}`, MAX_DIFFERENCE_PATH_LENGTH, MAX_DIFFERENCES_PER_RESOURCE);
    });
    const notification = buildDriftNotification({
      stackName: 'PlainStack',
      stackId: STACK_ID,
      stackDriftStatus: 'DRIFTED',
      detectedAt: DETECTED_AT,
      topicArn: TOPIC_ARN,
      driftedResources,
    });
    const payload = parseDefaultPayload(notification.message);

    expect(Buffer.byteLength(notification.message, 'utf8')).toBeLessThanOrEqual(SNS_MESSAGE_MAX_BYTES);
    expect(payload.omittedResourceCount).toBeGreaterThan(0);
    expect((payload.driftedResources as unknown[]).length).toBeLessThan(MAX_NOTIFIED_DRIFTED_RESOURCES);
    expect(notification.email).toContain('Omitted resources:');
  });
});

describe('buildFailureNotification', () => {
  it('builds a failure payload and email body', () => {
    const notification = buildFailureNotification({
      stackName: 'PlainStack',
      stackId: STACK_ID,
      detectedAt: DETECTED_AT,
      topicArn: TOPIC_ARN,
      reason: 'access denied',
    });

    expect(notification.subject).toBe('Stack drift detection failed: PlainStack');
    expect(parseDefaultPayload(notification.message)).toEqual({
      type: NOTIFICATION_TYPE.FAILURE,
      stackName: 'PlainStack',
      stackId: STACK_ID,
      detectedAt: DETECTED_AT,
      consoleURL: buildConsoleURL(parseArnParts(TOPIC_ARN), STACK_ID),
      account: '123456789012',
      region: 'us-east-1',
      reason: 'access denied',
    });
    expect(notification.email).toContain('Reason: access denied');
  });
});

describe('buildSummaryNotification', () => {
  it('builds a run-complete summary payload and email body', () => {
    const notification = buildSummaryNotification({
      detectedAt: DETECTED_AT,
      topicArn: TOPIC_ARN,
      targetCount: 4,
      drifted: 1,
      inSync: 2,
      notChecked: 1,
      failed: 0,
    });

    expect(notification.subject).toBe('Stack drift detection summary');
    expect(parseDefaultPayload(notification.message)).toEqual({
      type: NOTIFICATION_TYPE.SUMMARY,
      detectedAt: DETECTED_AT,
      account: '123456789012',
      region: 'us-east-1',
      targetCount: 4,
      drifted: 1,
      inSync: 2,
      notChecked: 1,
      failed: 0,
    });
    expect(notification.email).toContain('IN_SYNC: 2');
    expect(notification.payload.type).toBe(NOTIFICATION_TYPE.SUMMARY);
  });
});

describe('buildRunFailureNotification', () => {
  it('caps failed stack names and records the omitted count', () => {
    const notification = buildRunFailureNotification({
      detectedAt: DETECTED_AT,
      topicArn: TOPIC_ARN,
      targetCount: 3,
      failedStackNames: ['A', 'B', 'C'],
      nameLimit: 2,
      reason: 'Drift detection failed for 3 stacks: A, B, and 1 more',
    });

    expect(parseDefaultPayload(notification.message)).toEqual({
      type: NOTIFICATION_TYPE.RUN_FAILURE,
      detectedAt: DETECTED_AT,
      account: '123456789012',
      region: 'us-east-1',
      targetCount: 3,
      failed: 3,
      failedStackNames: ['A', 'B'],
      omittedFailedStackCount: 1,
      reason: 'Drift detection failed for 3 stacks: A, B, and 1 more',
    });
    expect(notification.email).toContain('Omitted failed stacks: 1');
  });

  it('omits the omitted-count line when every failed name fits', () => {
    const notification = buildRunFailureNotification({
      detectedAt: DETECTED_AT,
      topicArn: TOPIC_ARN,
      targetCount: 1,
      failedStackNames: ['PlainStack'],
      nameLimit: 10,
      reason: 'Drift detection failed for 1 stack: PlainStack',
    });

    expect(notification.email).not.toContain('Omitted failed stacks');
  });
});

describe('buildSnsMessageAttributes', () => {
  it('sets stack, status, account, and region', () => {
    expect(buildSnsMessageAttributes('PlainStack', FAILURE_DRIFT_STATUS, TOPIC_ARN)).toEqual({
      [SNS_MESSAGE_ATTRIBUTE.STACK_NAME]: { DataType: 'String', StringValue: 'PlainStack' },
      [SNS_MESSAGE_ATTRIBUTE.DRIFT_STATUS]: { DataType: 'String', StringValue: FAILURE_DRIFT_STATUS },
      [SNS_MESSAGE_ATTRIBUTE.ACCOUNT]: { DataType: 'String', StringValue: '123456789012' },
      [SNS_MESSAGE_ATTRIBUTE.REGION]: { DataType: 'String', StringValue: 'us-east-1' },
    });
  });
});

describe('logDriftDetails', () => {
  it('writes the full resource drift records', () => {
    const infoSpy = jest.spyOn(console, 'info').mockImplementation(() => undefined);
    const driftedResources: StackResourceDrift[] = [{
      StackId: STACK_ID,
      LogicalResourceId: 'Bucket',
      ResourceType: 'AWS::S3::Bucket',
      StackResourceDriftStatus: 'MODIFIED',
      Timestamp: new Date(DETECTED_AT),
      ExpectedProperties: '{"secret":"no"}',
    }];

    logDriftDetails('PlainStack', STACK_ID, driftedResources);

    expect(infoSpy).toHaveBeenCalledWith('StackDriftDetails', {
      stackName: 'PlainStack',
      stackId: STACK_ID,
      driftedResources,
    });
    infoSpy.mockRestore();
  });
});
