#!/usr/bin/env bash
export MSYS_NO_PATHCONV=1
# Build the Lambdas and deploy the stack. Usage: scripts/deploy.sh [voice-image-uri]
set -euo pipefail
cd "$(dirname "$0")/.."
REGION=ap-south-1
IOT=$(aws iot describe-endpoint --endpoint-type iot:Data-ATS --region $REGION --query endpointAddress --output text)
ORIGIN=$(aws ssm get-parameter --region $REGION --name /chaar-minute/origin-secret --with-decryption --query Parameter.Value --output text)
IMAGE=${1:-$(aws cloudformation describe-stacks --region $REGION --stack-name chaar-minute --query "Stacks[0].Parameters[?ParameterKey=='VoiceImageUri'].ParameterValue" --output text 2>/dev/null || echo "")}
[ "$IMAGE" = "None" ] && IMAGE=""
(cd backend && node build.mjs)
cd infra
sam validate --lint 2>/dev/null || sam validate
sam deploy --parameter-overrides "IotEndpoint=$IOT" "OriginSecret=$ORIGIN" "VoiceImageUri=$IMAGE"
