/** Default maximum duration of a durable execution, in hours. */
export const DEFAULT_EXECUTION_TIMEOUT_HOURS = 12;
/** Default seconds between drift detection status checks. */
export const DEFAULT_DETECTION_WAIT_INTERVAL_SECONDS = 30;
/** Default status checks for one stack, including the first check. */
export const DEFAULT_MAX_STATUS_CHECKS = 20;
/** Default number of stacks detected at the same time. */
export const DEFAULT_MAX_CONCURRENCY = 5;

/** Lambda environment variable for the wait interval in seconds. */
export const DETECTION_WAIT_INTERVAL_SECONDS_ENV = 'DETECTION_WAIT_INTERVAL_SECONDS';
/** Lambda environment variable for the per-stack status check limit. */
export const DETECTION_MAX_STATUS_CHECKS_ENV = 'DETECTION_MAX_STATUS_CHECKS';
/** Lambda environment variable for how many stacks are detected at once. */
export const STACK_DETECTION_MAX_CONCURRENCY_ENV = 'STACK_DETECTION_MAX_CONCURRENCY';
/** Lambda environment variable for the SNS topic ARN that receives drift notifications. */
export const NOTIFICATION_TOPIC_ARN_ENV = 'NOTIFICATION_TOPIC_ARN';
/** CloudWatch Logs token emitted when a drift-detection run fails. */
export const DRIFT_DETECTION_FAILED = 'DriftDetectionFailed';
/** Lambda environment variable that enables the run-complete summary notification. */
export const NOTIFICATION_SUMMARY_ENABLED_ENV = 'NOTIFICATION_SUMMARY_ENABLED';
/** Lambda environment variable that enables the run-level failure notification. */
export const NOTIFICATION_RUN_FAILURE_ENABLED_ENV = 'NOTIFICATION_RUN_FAILURE_ENABLED';
/** Lambda environment variable for the optional EventBridge bus ARN. */
export const NOTIFICATION_EVENT_BUS_ARN_ENV = 'NOTIFICATION_EVENT_BUS_ARN';
/** Environment value that turns an optional notification on. */
export const NOTIFICATION_FLAG_ENABLED = 'true';
/** Environment value that turns an optional notification off. */
export const NOTIFICATION_FLAG_DISABLED = 'false';
