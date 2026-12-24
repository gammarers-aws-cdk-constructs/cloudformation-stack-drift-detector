import { ProjenCdkConstructLibrary } from '@gammarers/projen-projects';
const project = new ProjenCdkConstructLibrary({
  cdkVersion: '2.232.0',
  projenrcTs: true,
  releaseToNpm: true,
  npmTrustedPublishing: true,
  name: 'cloudformation-stack-drift-detector',
  repositoryUrl: 'https://github.com/gammarers-aws-cdk-constructs/cloudformation-stack-drift-detector.git',
  description: 'AWS CDK construct that runs CloudFormation stack drift detection every day at 09:12 UTC and publishes drifted stacks to Amazon SNS.',
  keywords: ['aws', 'cdk', 'construct', 'cloudformation', 'stack', 'drift', 'detector', 'sns', 'eventbridge'],
  peerDeps: [
    // my packages
    'resource-criteria-validator@^0.4.1',
    'lambda-failure-detector@^0.4.4',
    'lambda-saturation-detector@^0.2.4',
  ],
  devDeps: [
    // my project package
    '@gammarers/projen-projects@^0.9.2',
    // aws durable packages
    '@aws/durable-execution-sdk-js@^3.1.0',
    '@aws/durable-execution-sdk-js-testing@^1.4.0',
    // aws sdk packages
    '@aws-sdk/client-cloudformation@^3.1116.0',
    '@aws-sdk/client-resource-groups-tagging-api@^3.1116.0',
    '@aws-sdk/client-eventbridge@^3.1116.0',
    '@aws-sdk/client-sns@^3.1116.0',
    '@smithy/node-http-handler@^4.14.2',
    // aws testing packages
    'aws-sdk-client-mock@^4.1.0',
    'aws-sdk-client-mock-jest@^4.1.0',
  ],
});
project.synth();
