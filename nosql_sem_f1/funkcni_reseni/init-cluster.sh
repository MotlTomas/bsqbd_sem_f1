#!/bin/sh
###############################################################################
# init-cluster.sh
# Spustí se automaticky jako Docker kontejner (mongo-init) při docker compose up
# Komunikuje s ostatními kontejnery přes Docker socket (docker exec)
#
# Pořadí inicializace (jednofázové – bez restartu):
#   1. rs.initiate na config serverech
#   2. rs.initiate na každém shardu
#   3. Vytvoření uživatelů na mongos (localhost exception aktivní – žádní
#      uživatelé ani shardy ještě nepřidány)
#   4. sh.addShard – přidání shardů s autentizací
#   5. enableSharding, chunk size, vytvoření kolekcí
#   6. Automatický import CSV dat (pokud jsou přítomna v /data)
###############################################################################

set -e

ADMIN_USER="${ADMIN_USER:-admin}"
ADMIN_PASS="${ADMIN_PASS:-admin}"
APP_USER="${APP_USER:-user}"
APP_PASS="${APP_PASS:-user}"
DB_NAME="${DB_NAME:-nosql_sem_f1}"

ADMIN_URI="mongodb://${ADMIN_USER}:${ADMIN_PASS}@127.0.0.1:27017/admin?authSource=admin"
DB_URI="mongodb://${ADMIN_USER}:${ADMIN_PASS}@127.0.0.1:27017/${DB_NAME}?authSource=admin"

###############################################################################
# Helper: čeká na dostupnost mongod/mongos přes docker exec
###############################################################################
wait_for() {
  container=$1
  port=$2
  i=0
  printf "Cekam na %s:%s " "$container" "$port"
  until docker exec "$container" mongosh "mongodb://127.0.0.1:${port}/admin" \
      --quiet --eval "db.adminCommand('ping')" >/dev/null 2>&1; do
    i=$((i+1))
    if [ "$i" -ge 50 ]; then
      echo " TIMEOUT"
      exit 1
    fi
    printf "."
    sleep 3
  done
  echo " OK"
}

###############################################################################
# Kontrola: cluster uz inicializovan?
###############################################################################
echo "Kontroluji stav clusteru..."
if docker exec mongos mongosh "${ADMIN_URI}" --quiet \
    --eval "db.adminCommand('ping')" >/dev/null 2>&1; then
  echo "Cluster uz je inicializovan. Preskakuji init."
  exit 0
fi
echo "Cluster neni inicializovan, spoustim inicializaci..."

###############################################################################
# 1) Config Server Replica Set
###############################################################################
echo ""
echo "=== INICIALIZACE CONFIG SERVER RS ==="
wait_for configsvr1 27019

docker exec configsvr1 mongosh "mongodb://127.0.0.1:27019/admin" --quiet --eval "
rs.initiate({
  _id: 'configRS', configsvr: true,
  members: [
    { _id: 0, host: 'configsvr1:27019' },
    { _id: 1, host: 'configsvr2:27019' },
    { _id: 2, host: 'configsvr3:27019' }
  ]
});
print('configRS: initiate OK');
"

sleep 10

###############################################################################
# 2) Shard Replica Sets
###############################################################################
echo ""
echo "=== INICIALIZACE SHARD RS ==="
for i in 1 2 3; do
  wait_for "shard${i}a" 27018
  docker exec "shard${i}a" mongosh "mongodb://127.0.0.1:27018/admin" --quiet --eval "
rs.initiate({
  _id: 'shard${i}RS',
  members: [
    { _id: 0, host: 'shard${i}a:27018' },
    { _id: 1, host: 'shard${i}b:27018' },
    { _id: 2, host: 'shard${i}c:27018' }
  ]
});
print('shard${i}RS: initiate OK');
"
done

echo "Cekam na primary v shard RS..."
sleep 15

###############################################################################
# 3) Vytvoření uživatelů přes mongos
#    DŮLEŽITÉ: musí proběhnout PŘED sh.addShard()
#    Localhost exception na mongos je aktivní jen když nejsou žádní uživatelé
#    ani žádné shardy
###############################################################################
echo ""
echo "=== VYTVORENI UZIVATELU ==="
wait_for mongos 27017

docker exec mongos mongosh "mongodb://127.0.0.1:27017/admin" --quiet --eval "
db.createUser({
  user: '${ADMIN_USER}',
  pwd:  '${ADMIN_PASS}',
  roles: [{ role: 'root', db: 'admin' }]
});
db.createUser({
  user: '${APP_USER}',
  pwd:  '${APP_PASS}',
  roles: [
    { role: 'readWrite',     db: '${DB_NAME}' },
    { role: 'clusterMonitor', db: 'admin' }
  ]
});
print('Uzivatele vytvoreni');
"

###############################################################################
# 4) Přidání shardů
###############################################################################
echo ""
echo "=== PRIDANI SHARDU ==="

docker exec mongos mongosh "${ADMIN_URI}" --quiet --eval "
sh.addShard('shard1RS/shard1a:27018,shard1b:27018,shard1c:27018');
sh.addShard('shard2RS/shard2a:27018,shard2b:27018,shard2c:27018');
sh.addShard('shard3RS/shard3a:27018,shard3b:27018,shard3c:27018');
print('Shardy pridany');
"

###############################################################################
# 5) Povolení shardingu + chunk size
###############################################################################
echo ""
echo "=== POVOLENI SHARDINGU ==="

docker exec mongos mongosh "${ADMIN_URI}" --quiet --eval "
sh.enableSharding('${DB_NAME}');
db.getSiblingDB('config').settings.updateOne(
  { _id: 'chunksize' },
  { \$set: { value: 1 } },
  { upsert: true }
);
print('Sharding povolen, chunk size = 1 MB');
"

###############################################################################
# 6) Vytvoření kolekcí s validačními schématy + sharding
###############################################################################
echo ""
echo "=== VYTVORENI KOLECCI ==="

docker exec mongos mongosh "${DB_URI}" --quiet --eval "

// ── lap_times ────────────────────────────────────────────────────────────────
db.createCollection('lap_times', {
  validator: {
    \$jsonSchema: {
      bsonType: 'object',
      required: ['raceId', 'driverId', 'lap', 'position', 'milliseconds'],
      properties: {
        raceId:       { bsonType: 'int'},
        driverId:     { bsonType: 'int'},
        lap:          { bsonType: 'int'},
        position:     { bsonType: ['int', 'null']},
        time:         { bsonType: ['string', 'null']},
        milliseconds: { bsonType: ['int', 'null']}
      }
    }
  }
});
sh.shardCollection('${DB_NAME}.lap_times', { raceId: 'hashed' });

// ── races ─────────────────────────────────────────────────────────────────────
db.createCollection('races', {
  validator: {
    \$jsonSchema: {
      bsonType: 'object',
      required: ['raceId', 'year', 'round', 'name', 'date'],
      properties: {
        raceId:    { bsonType: 'int' },
        year:      { bsonType: 'int', minimum: 1950 },
        round:     { bsonType: 'int', minimum: 1 },
        circuitId: { bsonType: 'int' },
        name:      { bsonType: 'string' },
        date:      { bsonType: 'string' },
        time:      { bsonType: ['string', 'null'] },
        url:       { bsonType: ['string', 'null'] }
      }
    }
  }
});
sh.shardCollection('${DB_NAME}.races', { raceId: 'hashed' });

// ── drivers ───────────────────────────────────────────────────────────────────
db.createCollection('drivers', {
  validator: {
    \$jsonSchema: {
      bsonType: 'object',
      required: ['driverId', 'driverRef', 'forename', 'surname'],
      properties: {
        driverId:    { bsonType: 'int' },
        driverRef:   { bsonType: 'string' },
        number:      { bsonType: ['int', 'null'] },
        code:        { bsonType: ['string', 'null'] },
        forename:    { bsonType: 'string' },
        surname:     { bsonType: 'string' },
        dob:         { bsonType: ['string', 'null'] },
        nationality: { bsonType: ['string', 'null'] },
        url:         { bsonType: ['string', 'null'] }
      }
    }
  }
});
sh.shardCollection('${DB_NAME}.drivers', { driverId: 'hashed' });

print('Kolekce vytvoreny, sharding nastaven');
"

###############################################################################
# 7) Automatický import dat (pokud jsou CSV soubory přítomny)
###############################################################################
echo ""
echo "=== IMPORT DAT ==="

if [ -f /data/drivers.csv ] && [ -f /data/races.csv ] && [ -f /data/lap_times.csv ]; then
  echo "CSV soubory nalezeny, importuji..."
  sh /scripts/import-data.sh
else
  echo "CSV soubory nenalezeny v /data/. Import preskocen."
  echo "Data lze importovat pozdeji:"
  echo "  docker compose run --rm init"
fi

echo ""
echo "======================================================"
echo " CLUSTER JE PLNE INICIALIZOVAN"
echo "======================================================"
echo " Compass Web:  http://localhost:8080"
echo " Admin:        ${ADMIN_USER} / ${ADMIN_PASS}"
echo " App user:     ${APP_USER} / ${APP_PASS}"
echo " Databaze:     ${DB_NAME}"
echo "======================================================"
