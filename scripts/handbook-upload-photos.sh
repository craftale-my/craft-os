#!/bin/sh
# Uploads docs/handbook/images/photos/*.jpg to the handbook-images bucket under seed/photos/.
# usage: scripts/handbook-upload-photos.sh <project-ref>
# Same keys as handbook-upload-diagrams.sh; prints no secret.
set -e
REF="$1"; [ -n "$REF" ] || { echo "usage: $0 <project-ref>"; exit 1; }
cd "$(dirname "$0")/.."
TOKEN=$(cat ~/.supabase-access-token)
KEY=$(curl -s "https://api.supabase.com/v1/projects/$REF/api-keys?reveal=true" -H "Authorization: Bearer $TOKEN" \
  | jq -r '([.[] | select(.type=="secret" and .name=="default")] + [.[] | select(.name=="service_role")])[0].api_key')
for f in docs/handbook/images/photos/*.jpg; do
  name=$(basename "$f")
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "https://$REF.supabase.co/storage/v1/object/handbook-images/seed/photos/$name" \
    -H "apikey: $KEY" -H "Authorization: Bearer $KEY" -H "Content-Type: image/jpeg" -H "x-upsert: true" --data-binary "@$f")
  echo "$name $code"
done
