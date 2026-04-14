# MongoDB Semestrální práce BSQBD – F1 World Championship

**Dataset:** [Formula 1 World Championship (1950–2020)](https://www.kaggle.com/datasets/rohanrao/formula-1-world-championship-1950-2020)

---

## Architektura

**MongoDB 8.0** – Sharded cluster v Dockeru:

| Komponenta     | Kontejnery       | Popis                          |
|----------------|------------------|--------------------------------|
| Config servery | 3 (configRS)     | Metadata a routing tabulky     |
| Shard 1        | 3 (shard1RS)     | Data replica set               |
| Shard 2        | 3 (shard2RS)     | Data replica set               |
| Shard 3        | 3 (shard3RS)     | Data replica set               |
| Mongos         | 1                | Query router                   |
| mongo-init     | 1                | Jednorázová inicializace       |
| Compass Web    | 1                | Web GUI na portu 8080          |

**Celkem 15 kontejnerů.** Inicializace probíhá plně automaticky přes `docker-compose.yml`.

### Kolekce a sharding

| Kolekce     | Záznamy   | Shard klíč              |
|-------------|-----------|-------------------------|
| `lap_times` | 589 081   | `{ raceId: "hashed" }`  |
| `races`     | 1 125     | `{ raceId: "hashed" }`  |
| `drivers`   | 861       | `{ driverId: "hashed" }`|

---

## Spuštění

### Požadavky

- Docker Desktop/Engine
- CSV soubory v `data/` (stáhnout z Kaggle):
  - `data/drivers.csv`
  - `data/races.csv`
  - `data/lap_times.csv`

### První spuštění

```bash
docker compose up -d
```

Inicializace probíhá automaticky. Pro sledování průběhu:

```bash
docker logs -f mongo-init
```

Compass Web bude dostupný na **http://localhost:8080** po dokončení inicializace (cca 1–2 minuty).

### Zastavení / reset

```bash
# Zastavit cluster a zachovat data
docker compose down

# Reset včetně dat
docker compose down -v
```

### Opětovný import dat

Pokud CSV soubory nebyly přítomny při prvním spuštění:

```bash
docker compose run --rm init
```

---

## Připojení

| Způsob       | Příkaz / URL                                                                 |
|--------------|------------------------------------------------------------------------------|
| Compass Web  | http://localhost:8080                                                        |
| mongosh      | `mongosh "mongodb://admin:admin@localhost:27017/nosql_sem_f1?authSource=admin"` |
| docker exec  | `docker exec -it mongos mongosh`                                             |

**Přihlašovací údaje:**
- Admin: `admin` / `admin`
- App user: `user` / `user`

---

## Struktura projektu

```
mongodb-semestralka/
├── docker-compose.yml          # Automatická inicializace clusteru
├── scripts/
│   ├── init-cluster.sh         # Inicializace Replica setů, uživatelů, shardingu, kolekcí
│   └── import-data.sh          # Import CSV datasetů
├── data/
│   ├── analyza_dat.ipynb       # Python analýza (Pandas/NumPy)
│   ├── drivers.csv             # F1 jezdci (861 záznamů)
│   ├── races.csv               # F1 závody (1 125 záznamů)
│   └── lap_times.csv           # Časy kol (589 081 záznamů)
├── dotazy/
│   └── dotazy.js               # 30 dotazů (5 kategorií)
└── .gitignore
```

---

## Dotazy

Soubor `dotazy/dotazy.js` obsahuje **30 dotazů** rozdělených do 5 kategorií:

| Kategorie                        | Dotazy  |
|----------------------------------|---------|
| 1. Agregační analýzy             | 1–6     |
| 2. Spojení kolekcí ($lookup)     | 7–12    |
| 3. Transformace dat              | 13–18   |
| 4. Práce s poli (arrays)         | 19–24   |
| 5. Indexy a cluster              | 25–30   |

Spuštění dotazů:

```bash
docker exec -it mongos mongosh \
  "mongodb://admin:admin@localhost:27017/nosql_sem_f1?authSource=admin" \
  --file /dev/stdin < dotazy/dotazy.js
```
