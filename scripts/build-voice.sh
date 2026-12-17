#!/usr/bin/env bash
# Build the voice container on AWS CodeBuild (no local Docker) and print the image URI.
set -euo pipefail
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/.."
REGION=ap-south-1
ACCT=$(aws sts get-caller-identity --query Account --output text)
BUCKET=chaar-minute-build-$ACCT
TAG=v$(date +%Y%m%d%H%M%S)
TMP=$(cygpath -m "$(mktemp -d)")
(cd voice && python -c "
import zipfile,os,sys
z=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED)
for f in ['server.mjs','package.json','package-lock.json','Dockerfile','buildspec.yml']: z.write(f)
z.close()" "$TMP/voice.zip")
aws s3 cp "$TMP/voice.zip" "s3://$BUCKET/voice.zip" --region $REGION >/dev/null
ID=$(aws codebuild start-build --region $REGION --project-name chaar-minute-voice --environment-variables-override name=IMAGE_TAG,value=$TAG --query build.id --output text)
echo "build $ID" >&2
while true; do
  S=$(aws codebuild batch-get-builds --region $REGION --ids "$ID" --query 'builds[0].buildStatus' --output text)
  [ "$S" != "IN_PROGRESS" ] && break
  sleep 10
done
[ "$S" = "SUCCEEDED" ] || { echo "build $S" >&2; exit 1; }
echo "$ACCT.dkr.ecr.$REGION.amazonaws.com/chaar-minute-voice:$TAG"
