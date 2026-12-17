#!/usr/bin/env bash
# Build the web app and publish it to the S3 origin behind CloudFront.
set -euo pipefail
export MSYS_NO_PATHCONV=1
cd "$(dirname "$0")/../web"
REGION=ap-south-1
out() { aws cloudformation describe-stacks --region $REGION --stack-name chaar-minute --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text; }
BUCKET=$(out WebBucketName)
DIST=$(out DistributionId)
npm run build --silent
# Hashed assets cache forever; entry points and the service worker never cache.
aws s3 sync dist/assets "s3://$BUCKET/assets" --region $REGION --cache-control "public,max-age=31536000,immutable" --delete
aws s3 sync dist "s3://$BUCKET" --region $REGION --exclude "assets/*" --cache-control "public,max-age=300" --delete
for f in index.html sw.js manifest.webmanifest; do
  aws s3 cp "dist/$f" "s3://$BUCKET/$f" --region $REGION --cache-control "no-cache" >/dev/null
done
aws cloudfront create-invalidation --distribution-id "$DIST" --paths "/index.html" "/sw.js" "/manifest.webmanifest" "/" >/dev/null
echo "published to https://$(aws cloudfront get-distribution --id "$DIST" --query Distribution.DomainName --output text)"
