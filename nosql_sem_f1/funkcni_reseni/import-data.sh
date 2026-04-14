#!/bin/sh
###############################################################################
# import-data.sh – Import F1 datasetů do MongoDB
#
# Funguje ve dvou režimech:
#   A) Uvnitř init kontejneru (docker compose up):
#      - data jsou namountována na /data
#      - spouští se automaticky z init-cluster.sh
#
#   B) Ze hosta (manuálně):
#      bash scripts/import-data.sh
#      - data se čtou z data/ relativně ke kořenu projektu
###############################################################################

set -e

ADMIN_USER="${ADMIN_USER:-admin}"
ADMIN_PASS="${ADMIN_PASS:-admin}"
DB_NAME="${DB_NAME:-nosql_sem_f1}"
URI="mongodb://${ADMIN_USER}:${ADMIN_PASS}@localhost:27017/${DB_NAME}?authSource=admin"

# Detekce datového adresáře (kontejner vs. host)
if [ -d /data ] && [ -f /data/drivers.csv ]; then
  DATA_DIR=/data
else
  # Manuální spuštění ze hosta – přejdi do kořene projektu
  SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
  cd "${SCRIPT_DIR}/.."
  DATA_DIR=data
fi

# Ověření, že soubory existují
for f in drivers.csv races.csv lap_times.csv; do
  if [ ! -f "${DATA_DIR}/${f}" ]; then
    echo "Chybi soubor: ${DATA_DIR}/${f}"
    exit 1
  fi
done

echo ""
echo "=== IMPORT DRIVERS ==="
docker exec -i mongos mongoimport \
  --uri "$URI" --collection drivers \
  --type csv --headerline --drop \
  < "${DATA_DIR}/drivers.csv"
echo "Drivers importovani"

echo ""
echo "=== IMPORT RACES ==="
docker exec -i mongos mongoimport \
  --uri "$URI" --collection races \
  --type csv --headerline --drop \
  < "${DATA_DIR}/races.csv"
echo "Races importovany"

echo ""
echo "=== IMPORT LAP_TIMES ==="
echo "(589 081 zaznamu – muze trvat par minut...)"

docker exec -i mongos mongoimport \
  --uri "$URI" --collection lap_times \
  --type csv --headerline --drop \
  < "${DATA_DIR}/lap_times.csv"
echo "Lap times importovany"

echo ""
echo "=== SPUSTENI BALANCERU ==="
docker exec mongos mongosh "$URI" --quiet --eval "
sh.startBalancer();
print('Balancer spusten');
"

echo ""
echo "=== OVERENI IMPORTU ==="
docker exec mongos mongosh "$URI" --quiet --eval "
print('drivers:   ' + db.drivers.countDocuments() + ' zaznamu');
print('races:     ' + db.races.countDocuments() + ' zaznamu');
print('lap_times: ' + db.lap_times.countDocuments() + ' zaznamu');
"

echo ""
echo "Import dokoncen"
