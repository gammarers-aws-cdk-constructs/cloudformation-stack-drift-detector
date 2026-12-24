import { App, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { CloudFormationStackDriftDetector } from '../src';

const NOTIFICATION_TOPIC_ARN = 'arn:aws:sns:us-east-1:123456789012:existing-topic';
/** p95 Duration threshold: timeout milliseconds times 0.8, rounded. */
const DURATION_P95_THRESHOLD_MS = 720_000;
/** p99 Duration threshold: timeout milliseconds times 0.9, rounded. */
const DURATION_P99_THRESHOLD_MS = 810_000;

const createStack = (): Stack => {
  const app = new App();
  return new Stack(app, 'TestStack', {
    env: {
      account: '123456789012',
      region: 'us-east-1',
    },
  });
};

describe('CloudFormationStackDriftDetector saturation detection', () => {
  it('creates no duration alarms when saturation detection is omitted', () => {
    const stack = createStack();
    new CloudFormationStackDriftDetector(stack, 'Detector', {
      notificationTopic: Topic.fromTopicArn(stack, 'NotificationTopic', NOTIFICATION_TOPIC_ARN),
    });
    const template = Template.fromStack(stack);

    template.resourceCountIs('AWS::CloudWatch::Alarm', 0);
    template.resourceCountIs('AWS::SNS::Topic', 0);
  });

  it('creates no duration alarms when saturation detection is disabled', () => {
    const stack = createStack();
    new CloudFormationStackDriftDetector(stack, 'Detector', {
      notificationTopic: Topic.fromTopicArn(stack, 'NotificationTopic', NOTIFICATION_TOPIC_ARN),
      saturationDetection: {
        enabled: false,
      },
    });
    const template = Template.fromStack(stack);

    template.resourceCountIs('AWS::CloudWatch::Alarm', 0);
    template.resourceCountIs('AWS::SNS::Topic', 0);
  });

  it('creates duration alarms without an SNS action when no alarm topic is set', () => {
    const stack = createStack();
    new CloudFormationStackDriftDetector(stack, 'Detector', {
      notificationTopic: Topic.fromTopicArn(stack, 'NotificationTopic', NOTIFICATION_TOPIC_ARN),
      saturationDetection: {
        enabled: true,
      },
    });
    const template = Template.fromStack(stack);
    const alarms = template.findResources('AWS::CloudWatch::Alarm');

    template.resourceCountIs('AWS::SNS::Topic', 0);
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      Namespace: 'AWS/Lambda',
      MetricName: 'Duration',
      ExtendedStatistic: 'p95',
      ComparisonOperator: 'GreaterThanOrEqualToThreshold',
      Threshold: DURATION_P95_THRESHOLD_MS,
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      Namespace: 'AWS/Lambda',
      MetricName: 'Duration',
      ExtendedStatistic: 'p99',
      ComparisonOperator: 'GreaterThanOrEqualToThreshold',
      Threshold: DURATION_P99_THRESHOLD_MS,
    });
    expect(Object.keys(alarms)).toHaveLength(2);
    for (const alarm of Object.values(alarms)) {
      expect(alarm.Properties?.AlarmActions).toBeUndefined();
    }
  });

  it('sends duration alarms to the provided alarm topic', () => {
    const stack = createStack();
    const alarmTopic = new Topic(stack, 'AlarmTopic');
    new CloudFormationStackDriftDetector(stack, 'Detector', {
      notificationTopic: Topic.fromTopicArn(stack, 'NotificationTopic', NOTIFICATION_TOPIC_ARN),
      saturationDetection: {
        enabled: true,
        alarmTopic,
      },
    });
    const template = Template.fromStack(stack);

    template.resourceCountIs('AWS::SNS::Topic', 1);
    template.hasResourceProperties('AWS::CloudWatch::Alarm', Match.objectLike({
      Namespace: 'AWS/Lambda',
      MetricName: 'Duration',
      ExtendedStatistic: 'p95',
      Threshold: DURATION_P95_THRESHOLD_MS,
      AlarmActions: Match.anyValue(),
    }));
    template.hasResourceProperties('AWS::CloudWatch::Alarm', Match.objectLike({
      Namespace: 'AWS/Lambda',
      MetricName: 'Duration',
      ExtendedStatistic: 'p99',
      Threshold: DURATION_P99_THRESHOLD_MS,
      AlarmActions: Match.anyValue(),
    }));
  });
});
