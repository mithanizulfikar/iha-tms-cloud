#!/bin/sh
# Daily backup of the database. Add to cron:  0 2 * * * /path/to/deploy/backup.sh
cd "$(dirname "$0")" && mkdir -p backups
docker compose exec -T db pg_dump -U iha iha_tms | gzip > "backups/iha_tms_$(date +%F).sql.gz"
find backups -name '*.sql.gz' -mtime +30 -delete
