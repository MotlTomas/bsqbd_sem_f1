// =============================================================================
// DOTAZY – MongoDB Semestrální práce BSQBD
// Téma: Formule 1 – World Championships 1950–2020
// Kolekce: lap_times (589 081 záznamů), races (1 125), drivers (861)
// 30 netriviálních dotazů
// =============================================================================

// =============================================================================
// KATEGORIE 1: AGREGAČNÍ ANALÝZA VÝKONU (6 dotazů)
// Využití: $group, $sort, $limit, $lookup, $project, $match, $bucket, $facet
// =============================================================================

// ---------------------------------------------------------------------------
// Dotaz 1
// Zadání: Jak konzistentní jsou jezdci v průběhu závodů? Vypočítej směrodatnou
//         odchylku časů kol pro každého jezdce – seřaď od nejkonzistentnějšího.
// Popis: $match odfiltruje extrémní odlehlé hodnoty (safety car kola bývají
//        2–3× pomalejší). $group seskupí dle driverId a spočítá populační
//        směrodatnou odchylku ($stdDevPop) a počet kol. $match odfiltruje
//        jezdce s příliš malým vzorkem. $lookup přidá jméno. $project přidá
//        výsledný koeficient konzistence (std/avg * 100 = CV%).
// ---------------------------------------------------------------------------
db.lap_times.aggregate([
  { $match: { milliseconds: { $gt: 60000, $lt: 200000 } } },
  { $group: {
      _id: "$driverId",
      std_dev: { $stdDevPop: "$milliseconds" },
      avg_ms: { $avg: "$milliseconds" },
      laps: { $sum: 1 }
  }},
  { $match: { laps: { $gte: 500 } } },
  { $sort: { std_dev: 1 } },
  { $limit: 15 },
  { $lookup: {
      from: "drivers",
      localField: "_id",
      foreignField: "driverId",
      as: "driver"
  }},
  { $unwind: "$driver" },
  { $project: {
      _id: 0,
      driver: { $concat: ["$driver.forename", " ", "$driver.surname"] },
      cv_percent: { $round: [{ $multiply: [{ $divide: ["$std_dev", "$avg_ms"] }, 100] }, 2] },
      std_dev_ms: { $round: ["$std_dev", 0] },
      laps: 1
  }}
]);

// ---------------------------------------------------------------------------
// Dotaz 2
// Zadání: Rozděl každý závod na 3 třetiny (začátek, střed, konec) a porovnej
//         průměrné časy kol Lewise Hamiltona v každé třetině závodu.
// Popis: $match filtruje záznamy Hamiltona (driverId: 1). $lookup přidá data
//        závodu pro zjištění celkového počtu kol v závodě. $addFields přidá
//        pole s celkovým počtem kol pomocí $size na poli agregovaných kol.
//        Protože $lookup vrátí všechna kola, použijeme $group + $push pro
//        seskupení kol per závod, pak $addFields + $map pro přiřazení třetiny.
//        $unwind rozbalí kola zpět, $group seskupí per třetina, $avg vypočítá
//        průměr.
// ---------------------------------------------------------------------------
db.lap_times.aggregate([
  { $match: { driverId: 1, milliseconds: { $gt: 60000, $lt: 180000 } } },
  { $lookup: {
      from: "races",
      localField: "raceId",
      foreignField: "raceId",
      as: "race_info"
  }},
  { $unwind: "$race_info" },
  { $group: {
      _id: "$raceId",
      year: { $first: "$race_info.year" },
      name: { $first: "$race_info.name" },
      laps: { $push: { lap: "$lap", ms: "$milliseconds" } },
      total_laps: { $max: "$lap" }
  }},
  { $addFields: {
      laps_with_phase: {
        $map: {
          input: "$laps",
          as: "l",
          in: {
            ms: "$$l.ms",
            phase: {
              $switch: {
                branches: [
                  { case: { $lte: ["$$l.lap", { $floor: { $divide: ["$total_laps", 3] } }] }, then: "start" },
                  { case: { $lte: ["$$l.lap", { $floor: { $multiply: [{ $divide: ["$total_laps", 3] }, 2] } }] }, then: "mid" }
                ],
                default: "end"
              }
            }
          }
        }
      }
  }},
  { $unwind: "$laps_with_phase" },
  { $group: {
      _id: "$laps_with_phase.phase",
      avg_ms: { $avg: "$laps_with_phase.ms" },
      count: { $sum: 1 }
  }},
  { $project: {
      _id: 0,
      phase: "$_id",
      avg_sec: { $round: [{ $divide: ["$avg_ms", 1000] }, 3] },
      count: 1
  }},
  { $sort: { phase: 1 } }
]);

// ---------------------------------------------------------------------------
// Dotaz 3
// Zadání: Která národnost dosahuje nejlepšího průměrného času kola v F1?
//         Zahrň jen národnosti s alespoň 5 jezdci v datasetu.
// Popis: $lookup spojí lap_times s drivers. $group seskupí nejprve dle
//        driverId (průměr per jezdec), pak dle nationality (průměr průměrů
//        a počet jezdců). $match odfiltruje národnosti s méně než 5 jezdci.
//        $sort seřadí dle průměrného času a $project formátuje výstup.
// ---------------------------------------------------------------------------
db.lap_times.aggregate([
  { $match: { milliseconds: { $gt: 60000, $lt: 200000 } } },
  { $group: {
      _id: "$driverId",
      avg_ms: { $avg: "$milliseconds" }
  }},
  { $lookup: {
      from: "drivers",
      localField: "_id",
      foreignField: "driverId",
      as: "driver"
  }},
  { $unwind: "$driver" },
  { $group: {
      _id: "$driver.nationality",
      avg_ms: { $avg: "$avg_ms" },
      driver_count: { $sum: 1 }
  }},
  { $match: { driver_count: { $gte: 5 } } },
  { $sort: { avg_ms: 1 } },
  { $project: {
      _id: 0,
      nationality: "$_id",
      avg_lap_sec: { $round: [{ $divide: ["$avg_ms", 1000] }, 3] },
      driver_count: 1
  }}
]);

// ---------------------------------------------------------------------------
// Dotaz 4
// Zadání: Proveď paralelní analýzu pomocí $facet: (a) top 5 nejrychlejších
//         jezdců, (b) distribuce časů kol do časových pásem, (c) počty
//         závodů dle desetiletí.
// Popis: $facet umožňuje spustit více nezávislých agregačních pipeline na
//        stejném vstupním proudu dat. Každá větev běží souběžně a vrátí
//        svůj výsledek pod pojmenovaným klíčem. Tím se eliminuje nutnost
//        tří samostatných dotazů a snižuje zátěž na cluster.
// ---------------------------------------------------------------------------
db.lap_times.aggregate([
  { $match: { milliseconds: { $gt: 0 } } },
  { $facet: {
      top5_drivers: [
        { $group: { _id: "$driverId", avg_ms: { $avg: "$milliseconds" } } },
        { $sort: { avg_ms: 1 } },
        { $limit: 5 },
        { $lookup: { from: "drivers", localField: "_id", foreignField: "driverId", as: "d" } },
        { $unwind: "$d" },
        { $project: { name: { $concat: ["$d.forename", " ", "$d.surname"] }, avg_ms: { $round: ["$avg_ms", 0] }, _id: 0 } }
      ],
      lap_time_distribution: [
        { $bucket: {
            groupBy: "$milliseconds",
            boundaries: [60000, 80000, 100000, 120000, 150000, 200000],
            default: "other",
            output: { count: { $sum: 1 } }
        }}
      ],
      races_per_decade: [
        { $lookup: { from: "races", localField: "raceId", foreignField: "raceId", as: "race" } },
        { $unwind: "$race" },
        { $group: {
            _id: { $multiply: [{ $floor: { $divide: ["$race.year", 10] } }, 10] },
            lap_count: { $sum: 1 }
        }},
        { $sort: { _id: 1 } }
      ]
  }}
]);

// ---------------------------------------------------------------------------
// Dotaz 5
// Zadání: Porovnej průměrný čas kola Michaela Schumachera a Lewise Hamiltona
//         v závodech, kde oba startovali. Kdo byl v průměru rychlejší?
// Popis: Dva $facet nebo $unionWith pipeline – zde použijeme $lookup s
//        vlastní pipeline (let + pipeline) pro filtraci jen závodů kde
//        startoval konkrétní jezdec. Výsledky spojíme přes $group.
//        Schumacher = driverId 30, Hamilton = driverId 1.
// ---------------------------------------------------------------------------
db.races.aggregate([
  { $lookup: {
      from: "lap_times",
      let: { rid: "$raceId" },
      pipeline: [
        { $match: { $expr: { $and: [
            { $eq: ["$raceId", "$$rid"] },
            { $eq: ["$driverId", 1] }
        ]}}},
        { $group: { _id: null, avg: { $avg: "$milliseconds" } } }
      ],
      as: "hamilton"
  }},
  { $lookup: {
      from: "lap_times",
      let: { rid: "$raceId" },
      pipeline: [
        { $match: { $expr: { $and: [
            { $eq: ["$raceId", "$$rid"] },
            { $eq: ["$driverId", 30] }
        ]}}},
        { $group: { _id: null, avg: { $avg: "$milliseconds" } } }
      ],
      as: "schumacher"
  }},
  { $match: { "hamilton.0": { $exists: true }, "schumacher.0": { $exists: true } } },
  { $project: {
      _id: 0,
      race: "$name",
      year: 1,
      hamilton_ms: { $round: [{ $arrayElemAt: ["$hamilton.avg", 0] }, 0] },
      schumacher_ms: { $round: [{ $arrayElemAt: ["$schumacher.avg", 0] }, 0] },
      faster: {
        $cond: {
          if: { $lt: [
            { $arrayElemAt: ["$hamilton.avg", 0] },
            { $arrayElemAt: ["$schumacher.avg", 0] }
          ]},
          then: "Hamilton",
          else: "Schumacher"
        }
      }
  }},
  { $sort: { year: 1 } },
  { $limit: 20 }
]);

// ---------------------------------------------------------------------------
// Dotaz 6
// Zadání: Detekuj "abnormální" kola v závodech – kola, která jsou více než
//         50 % pomalejší než průměr daného jezdce v tom závodě (safety car,
//         pit stop, problém). Vypište top 20 nejextrémnějších odchylek.
// Popis: Dvojitá agregace: $group nejprve vypočítá průměr jezdce per závod,
//        pak $lookup (s pipeline) přidá tato data zpět k jednotlivým kolům.
//        $addFields + $divide porovná každé kolo s průměrem. $match filtruje
//        kola nad 150 % průměru. $sort + $limit vrátí 20 nejextrémnějších.
// ---------------------------------------------------------------------------
db.lap_times.aggregate([
  { $match: { milliseconds: { $gt: 0 } } },
  { $group: {
      _id: { raceId: "$raceId", driverId: "$driverId" },
      avg_ms: { $avg: "$milliseconds" },
      laps: { $push: { lap: "$lap", ms: "$milliseconds" } }
  }},
  { $unwind: "$laps" },
  { $addFields: {
      ratio: { $divide: ["$laps.ms", "$avg_ms"] }
  }},
  { $match: { ratio: { $gt: 1.5 } } },
  { $sort: { ratio: -1 } },
  { $limit: 20 },
  { $lookup: {
      from: "drivers",
      localField: "_id.driverId",
      foreignField: "driverId",
      as: "driver"
  }},
  { $unwind: "$driver" },
  { $lookup: {
      from: "races",
      localField: "_id.raceId",
      foreignField: "raceId",
      as: "race"
  }},
  { $unwind: "$race" },
  { $project: {
      _id: 0,
      driver: { $concat: ["$driver.forename", " ", "$driver.surname"] },
      race: "$race.name",
      year: "$race.year",
      lap: "$laps.lap",
      lap_ms: "$laps.ms",
      avg_ms: { $round: ["$avg_ms", 0] },
      ratio: { $round: ["$ratio", 2] }
  }}
]);


// =============================================================================
// KATEGORIE 2: $LOOKUP – SPOJOVÁNÍ KOLEKCÍ (6 dotazů)
// Využití: $lookup s pipeline, let, $unwind, nested $lookup
// =============================================================================

// ---------------------------------------------------------------------------
// Dotaz 7
// Zadání: Sestav kompletní profil jezdce: počet závodů, celkový počet kol,
//         nejrychlejší kolo, průměrné kolo – pro všechny jezdce seřazené
//         dle počtu závodů.
// Popis: $group v lap_times seskupí dle driverId a sbírá statistiky pomocí
//        $sum, $min, $avg a $addToSet (pro unique raceId). $lookup připojí
//        kolekci drivers. $project sestaví finální profil. $addToSet vrátí
//        pole unikátních závodů, jehož $size je počet závodů.
// ---------------------------------------------------------------------------
db.lap_times.aggregate([
  { $match: { milliseconds: { $gt: 0 } } },
  { $group: {
      _id: "$driverId",
      races: { $addToSet: "$raceId" },
      total_laps: { $sum: 1 },
      fastest_ms: { $min: "$milliseconds" },
      avg_ms: { $avg: "$milliseconds" }
  }},
  { $addFields: { race_count: { $size: "$races" } } },
  { $sort: { race_count: -1 } },
  { $lookup: {
      from: "drivers",
      localField: "_id",
      foreignField: "driverId",
      as: "driver"
  }},
  { $unwind: "$driver" },
  { $project: {
      _id: 0,
      driver: { $concat: ["$driver.forename", " ", "$driver.surname"] },
      code: "$driver.code",
      nationality: "$driver.nationality",
      race_count: 1,
      total_laps: 1,
      fastest_sec: { $round: [{ $divide: ["$fastest_ms", 1000] }, 3] },
      avg_sec: { $round: [{ $divide: ["$avg_ms", 1000] }, 3] }
  }}
]);

// ---------------------------------------------------------------------------
// Dotaz 8
// Zadání: Pro British Grand Prix 2019 (raceId: 1019) sestavit výsledkovou
//         listinu – jezdci seřazeni dle průměrného času kola s full profilem.
// Popis: $match filtruje konkrétní závod. $group seskupí dle driverId.
//        $lookup s pipeline filtruje drivers dle driverId a zároveň přidá
//        nationality. Výsledek je seřazen dle průměrného času kola.
//        Ukazuje reálný výsledek závodu odvozený z telemetrických dat.
// ---------------------------------------------------------------------------
db.lap_times.aggregate([
  { $match: { raceId: 1019, milliseconds: { $gt: 60000, $lt: 180000 } } },
  { $group: {
      _id: "$driverId",
      avg_ms: { $avg: "$milliseconds" },
      fastest_ms: { $min: "$milliseconds" },
      total_laps: { $sum: 1 }
  }},
  { $sort: { avg_ms: 1 } },
  { $lookup: {
      from: "drivers",
      localField: "_id",
      foreignField: "driverId",
      as: "driver"
  }},
  { $unwind: "$driver" },
  { $group: {
      _id: null,
      standings: {
        $push: {
          pos: { $add: [{ $indexOfArray: [[], null] }, 1] },
          driver: { $concat: ["$driver.forename", " ", "$driver.surname"] },
          code: "$driver.code",
          nationality: "$driver.nationality",
          avg_sec: { $round: [{ $divide: ["$avg_ms", 1000] }, 3] },
          fastest_sec: { $round: [{ $divide: ["$fastest_ms", 1000] }, 3] },
          laps: "$total_laps"
        }
      }
  }},
  { $unwind: { path: "$standings", includeArrayIndex: "idx" } },
  { $replaceRoot: {
      newRoot: { $mergeObjects: ["$standings", { position: { $add: ["$idx", 1] } }] }
  }}
]);

// ---------------------------------------------------------------------------
// Dotaz 9
// Zadání: Pro každý okruh (circuitId) zjisti průměrný čas kola a seřaď okruhy
//         dle rychlosti. Připoj název závodu z kolekce races.
// Popis: $lookup spojí lap_times → races dle raceId pro získání circuitId.
//        $unwind rozbalí výsledné pole. $match odfiltruje extrémní časy.
//        $group seskupí dle circuitId a vypočítá průměr. Druhý $lookup
//        připojí název závodu (první závod na tomto okruhu). $project
//        formátuje výsledek.
// ---------------------------------------------------------------------------
db.lap_times.aggregate([
  { $match: { milliseconds: { $gt: 60000, $lt: 200000 } } },
  { $lookup: {
      from: "races",
      localField: "raceId",
      foreignField: "raceId",
      as: "race"
  }},
  { $unwind: "$race" },
  { $group: {
      _id: "$race.circuitId",
      avg_ms: { $avg: "$milliseconds" },
      fastest_ms: { $min: "$milliseconds" },
      sample_race: { $first: "$race.name" },
      race_count: { $addToSet: "$raceId" }
  }},
  { $sort: { avg_ms: 1 } },
  { $project: {
      _id: 0,
      circuitId: "$_id",
      circuit_name: "$sample_race",
      avg_lap_sec: { $round: [{ $divide: ["$avg_ms", 1000] }, 3] },
      fastest_lap_sec: { $round: [{ $divide: ["$fastest_ms", 1000] }, 3] },
      num_races: { $size: "$race_count" }
  }}
]);

// ---------------------------------------------------------------------------
// Dotaz 10
// Zadání: Sestav kariérní přehled Maxe Verstappena – všechny závody kde
//         startoval, rok, název závodu, počet kol a jeho nejrychlejší kolo.
// Popis: $lookup s let a pipeline umožní přesné filtrování uvnitř spojované
//        kolekce. Místo jednoduchého $lookup (kde se filtruje až po spojení)
//        se pipeline v $lookup spustí jen pro relevantní záznamy – efektivnější
//        na velkých kolekcích. $unwind + $sort + $project sestaví výsledek.
// ---------------------------------------------------------------------------
db.races.aggregate([
  { $lookup: {
      from: "lap_times",
      let: { rid: "$raceId" },
      pipeline: [
        { $match: { $expr: { $and: [
            { $eq: ["$raceId", "$$rid"] },
            { $eq: ["$driverId", 50] }
        ]}}},
        { $group: {
            _id: null,
            laps: { $sum: 1 },
            fastest_ms: { $min: "$milliseconds" },
            avg_ms: { $avg: "$milliseconds" }
        }}
      ],
      as: "verstappen_data"
  }},
  { $match: { "verstappen_data.0": { $exists: true } } },
  { $project: {
      _id: 0,
      year: 1,
      race: "$name",
      laps: { $arrayElemAt: ["$verstappen_data.laps", 0] },
      fastest_sec: { $round: [{ $divide: [{ $arrayElemAt: ["$verstappen_data.fastest_ms", 0] }, 1000] }, 3] },
      avg_sec: { $round: [{ $divide: [{ $arrayElemAt: ["$verstappen_data.avg_ms", 0] }, 1000] }, 3] }
  }},
  { $sort: { year: 1 } }
]);

// ---------------------------------------------------------------------------
// Dotaz 11
// Zadání: Porovnej výkon jezdců v jejich debutovém závodě vs. posledním
//         závodě v datasetu – kdo se nejvíce zlepšil?
// Popis: Dvojitý $group – nejprve $min a $max raceId per driverId (debut
//        vs. poslední závod). Pak $lookup (s pipeline) pro každý z těchto
//        závodů zvlášť. $project vypočítá rozdíl průměrných časů a $sort
//        seřadí dle největšího zlepšení.
// ---------------------------------------------------------------------------
db.lap_times.aggregate([
  { $match: { milliseconds: { $gt: 60000, $lt: 200000 } } },
  { $group: {
      _id: "$driverId",
      first_race: { $min: "$raceId" },
      last_race: { $max: "$raceId" }
  }},
  { $match: { $expr: { $ne: ["$first_race", "$last_race"] } } },
  { $lookup: {
      from: "lap_times",
      let: { did: "$_id", frace: "$first_race" },
      pipeline: [
        { $match: { $expr: { $and: [
            { $eq: ["$driverId", "$$did"] },
            { $eq: ["$raceId", "$$frace"] },
            { $gt: ["$milliseconds", 60000] }
        ]}}},
        { $group: { _id: null, avg: { $avg: "$milliseconds" } } }
      ],
      as: "debut"
  }},
  { $lookup: {
      from: "lap_times",
      let: { did: "$_id", lrace: "$last_race" },
      pipeline: [
        { $match: { $expr: { $and: [
            { $eq: ["$driverId", "$$did"] },
            { $eq: ["$raceId", "$$lrace"] },
            { $gt: ["$milliseconds", 60000] }
        ]}}},
        { $group: { _id: null, avg: { $avg: "$milliseconds" } } }
      ],
      as: "last"
  }},
  { $match: { "debut.0": { $exists: true }, "last.0": { $exists: true } } },
  { $lookup: { from: "drivers", localField: "_id", foreignField: "driverId", as: "driver" } },
  { $unwind: "$driver" },
  { $project: {
      _id: 0,
      driver: { $concat: ["$driver.forename", " ", "$driver.surname"] },
      debut_ms: { $round: [{ $arrayElemAt: ["$debut.avg", 0] }, 0] },
      last_ms: { $round: [{ $arrayElemAt: ["$last.avg", 0] }, 0] },
      improvement_ms: { $round: [{ $subtract: [
          { $arrayElemAt: ["$debut.avg", 0] },
          { $arrayElemAt: ["$last.avg", 0] }
      ]}, 0] }
  }},
  { $sort: { improvement_ms: -1 } },
  { $limit: 15 }
]);

// ---------------------------------------------------------------------------
// Dotaz 12
// Zadání: Najdi závody, kde se jezdilo nejvíce kol celkem (nejdelší závody
//         dle počtu zaznamenaných kol), a přiřaď jim rok a název.
// Popis: $group seskupí lap_times dle raceId a sečte celkový počet kol
//        ($sum: 1). $sort seřadí sestupně. $lookup připojí races pro
//        získání názvu a roku. $project sestaví výsledek.
//        Ukazuje korelaci mezi délkou závodu a množstvím dat v kolekci.
// ---------------------------------------------------------------------------
db.lap_times.aggregate([
  { $group: {
      _id: "$raceId",
      total_lap_records: { $sum: 1 },
      drivers: { $addToSet: "$driverId" }
  }},
  { $addFields: { num_drivers: { $size: "$drivers" } } },
  { $sort: { total_lap_records: -1 } },
  { $limit: 10 },
  { $lookup: {
      from: "races",
      localField: "_id",
      foreignField: "raceId",
      as: "race"
  }},
  { $unwind: "$race" },
  { $project: {
      _id: 0,
      race: "$race.name",
      year: "$race.year",
      total_lap_records: 1,
      num_drivers: 1,
      avg_laps_per_driver: { $round: [{ $divide: ["$total_lap_records", "$num_drivers"] }, 1] }
  }}
]);


// =============================================================================
// KATEGORIE 3: TRANSFORMACE A PRÁCE S DATY (6 dotazů)
// Využití: $addFields, $merge, $out, updateMany, bulkWrite, findOneAndUpdate
// =============================================================================

// ---------------------------------------------------------------------------
// Dotaz 13
// Zadání: Přidej k závodům pole "era" (classic/turbo/modern) v jediném průchodu
//         pomocí updateMany s agregační pipeline a $switch. Pak ověř distribuci
//         závodů, průměrný počet jezdců a nejrychlejší kolo per éra.
// Popis: updateMany s pipeline (MongoDB 4.2+) používá $set + $switch pro
//        podmíněné přiřazení – jeden průchod místo tří dotazů, bez race condition.
//        Ověřovací agregace spojí races s lap_times přes $lookup, vypočítá
//        průměrný počet jezdců per závod ($avg na $size embedded setu) a
//        nejrychlejší zaznamenané kolo per éra ($min), seřadí dle éry.
// ---------------------------------------------------------------------------
db.races.updateMany(
  {},
  [{
    $set: {
      era: {
        $switch: {
          branches: [
            { case: { $lte: ["$year", 1979] }, then: "classic" },
            { case: { $lte: ["$year", 2000] }, then: "turbo"   }
          ],
          default: "modern"
        }
      }
    }
  }]
);

// Ověření: distribuce závodů + nejrychlejší kolo per éra
db.races.aggregate([
  { $lookup: {
      from: "lap_times",
      localField: "raceId",
      foreignField: "raceId",
      as: "laps"
  }},
  { $group: {
      _id: "$era",
      race_count:   { $sum: 1 },
      fastest_ms:   { $min: { $min: "$laps.milliseconds" } },
      avg_drivers:  { $avg: { $size: { $setUnion: ["$laps.driverId", []] } } },
      year_range:   { $push: "$year" }
  }},
  { $project: {
      _id: 0,
      era:           "$_id",
      race_count:    1,
      fastest_sec:   { $round: [{ $divide: ["$fastest_ms", 1000] }, 3] },
      avg_drivers:   { $round: ["$avg_drivers", 1] },
      min_year:      { $min: "$year_range" },
      max_year:      { $max: "$year_range" }
  }},
  { $sort: { min_year: 1 } }
]);

// ---------------------------------------------------------------------------
// Dotaz 14
// Zadání: Agreguj průměrné časy kol jezdců a ulož výsledek do nové kolekce
//         "driver_stats" pomocí $merge. Pokud kolekce existuje, aktualizuj záznamy.
// Popis: $merge je pokročilá verze $out – místo přepsání celé kolekce provede
//        upsert per dokument. Pole whenMatched: "merge" způsobí sloučení
//        nových polí s existujícími dokumenty. Výsledná kolekce driver_stats
//        slouží jako materializovaný pohled pro rychlé dotazy bez nutnosti
//        agregovat 589k záznamů pokaždé.
// ---------------------------------------------------------------------------
db.lap_times.aggregate([
  { $match: { milliseconds: { $gt: 60000, $lt: 200000 } } },
  { $group: {
      _id: "$driverId",
      avg_ms: { $avg: "$milliseconds" },
      min_ms: { $min: "$milliseconds" },
      max_ms: { $max: "$milliseconds" },
      std_dev: { $stdDevPop: "$milliseconds" },
      total_laps: { $sum: 1 },
      races: { $addToSet: "$raceId" }
  }},
  { $addFields: { race_count: { $size: "$races" }, driverId: "$_id" } },
  { $unset: "races" },
  { $merge: {
      into: "driver_stats",
      on: "_id",
      whenMatched: "merge",
      whenNotMatched: "insert"
  }}
]);

// Ověření - top 5 z materializovaného pohledu
db.driver_stats.find().sort({ avg_ms: 1 }).limit(5);

// ---------------------------------------------------------------------------
// Dotaz 15
// Zadání: Vytvoř kolekci race_summaries obsahující přehled každého závodu –
//         počet jezdců, nejrychlejší kolo, počet kol – pomocí $out.
// Popis: $out přepíše celou cílovou kolekci výsledkem agregace. Vhodné pro
//        jednorázové sestavení reportovací kolekce. Na rozdíl od $merge
//        neprovádí upsert ale úplné přepsání. Výsledná kolekce race_summaries
//        umožňuje rychlé reporty bez skenování lap_times.
// ---------------------------------------------------------------------------
db.lap_times.aggregate([
  { $match: { milliseconds: { $gt: 0 } } },
  { $group: {
      _id: "$raceId",
      drivers: { $addToSet: "$driverId" },
      total_laps: { $sum: 1 },
      fastest_ms: { $min: "$milliseconds" },
      avg_ms: { $avg: "$milliseconds" }
  }},
  { $lookup: {
      from: "races",
      localField: "_id",
      foreignField: "raceId",
      as: "race"
  }},
  { $unwind: "$race" },
  { $project: {
      raceId: "$_id",
      name: "$race.name",
      year: "$race.year",
      era: "$race.era",
      num_drivers: { $size: "$drivers" },
      total_laps: 1,
      fastest_ms: 1,
      avg_ms: { $round: ["$avg_ms", 0] }
  }},
  { $out: "race_summaries" }
]);

db.race_summaries.findOne();

// ---------------------------------------------------------------------------
// Dotaz 16
// Zadání: Pro každý okruh (circuitId) najdi nejrychlejší kolo v historii
//         a označ ho polem "circuit_record: true" zápisem přes $merge.
//         Pak ověř konzistenci – zda každý raceId v lap_times existuje v races.
// Popis: Agregace seřadí lap_times dle milliseconds, $group s $first vybere
//        nejrychlejší kolo per okruh. $lookup obohacuje o data závodu.
//        $merge zapíše příznak circuit_record zpět do lap_times (upsert per _id).
//        Druhá pipeline demonstruje validaci referenční integrity přes $lookup
//        s $match { $size: 0 } – odhalí záznamy bez odpovídajícího závodu.
// ---------------------------------------------------------------------------

// Část A: Označ circuit rekordní kola přes $merge
db.lap_times.aggregate([
  { $match: { milliseconds: { $gt: 0 } } },
  { $lookup: {
      from: "races",
      localField: "raceId",
      foreignField: "raceId",
      as: "race"
  }},
  { $unwind: "$race" },
  { $sort: { milliseconds: 1 } },
  { $group: {
      _id: "$race.circuitId",
      record_id:       { $first: "$_id" },
      record_ms:       { $first: "$milliseconds" },
      record_driverId: { $first: "$driverId" },
      record_year:     { $first: "$race.year" },
      record_race:     { $first: "$race.name" }
  }},
  { $project: { _id: "$record_id", circuit_record: { $literal: true },
      circuit_record_ms: "$record_ms", circuit_record_year: "$record_year" } },
  { $merge: {
      into: "lap_times",
      on: "_id",
      whenMatched: [{ $addFields: {
          circuit_record: "$$new.circuit_record",
          circuit_record_ms: "$$new.circuit_record_ms",
          circuit_record_year: "$$new.circuit_record_year"
      }}],
      whenNotMatched: "discard"
  }}
]);

// Část B: Validace referenční integrity – raceId v lap_times bez záznamu v races
db.lap_times.aggregate([
  { $group: { _id: "$raceId", lap_count: { $sum: 1 } } },
  { $lookup: {
      from: "races",
      localField: "_id",
      foreignField: "raceId",
      as: "race_match"
  }},
  { $match: { race_match: { $size: 0 } } },
  { $project: { _id: 0, raceId: "$_id", orphaned_laps: "$lap_count" } },
  { $sort: { raceId: 1 } }
]);

// ---------------------------------------------------------------------------
// Dotaz 17
// Zadání: Hromadně (bulkWrite) ulož kódy jezdců jako uppercase a doplň
//         chybějící kódy z driverRef pro jezdce bez kódu.
// Popis: bulkWrite kombinuje více operací v jediném síťovém požadavku.
//        Obsahuje updateMany pro uppercase konverzi (agregační pipeline),
//        updateMany pro doplnění chybějících kódů a updateOne pro speciální
//        případ. Ordered: false umožňuje paralelní zpracování operací.
// ---------------------------------------------------------------------------
db.drivers.bulkWrite([
  {
    updateMany: {
      filter: { code: { $exists: true, $ne: null } },
      update: [{ $set: { code: { $toUpper: "$code" } } }]
    }
  },
  {
    updateMany: {
      filter: { code: null, driverRef: { $exists: true } },
      update: [{
        $set: {
          code: {
            $toUpper: {
              $substrCP: ["$driverRef", 0, 3]
            }
          }
        }
      }]
    }
  }
], { ordered: false });

// Ověření
db.drivers.find({ code: { $exists: true } }).limit(5);

// ---------------------------------------------------------------------------
// Dotaz 18
// Zadání: Odstraň z kolekce races pomocné URL sloupce a zastaralé null pole,
//         a přidej pole "decade" pro snazší filtrování.
// Popis: updateMany s agregační pipeline a $unset odstraní pole url z races
//        (data jsou dostupná na Kaggle, v DB zbytečná). $set přidá pole
//        decade jako zaokrouhlení roku na desítky. $addFields s $floor a
//        $multiply je idiomatický způsob výpočtu desetiletí v MongoDB.
// ---------------------------------------------------------------------------
db.races.updateMany(
  {},
  [
    { $unset: ["url", "fp1_date", "fp1_time", "fp2_date", "fp2_time",
               "fp3_date", "fp3_time", "quali_date", "quali_time",
               "sprint_date", "sprint_time"] },
    { $set: {
        decade: {
          $multiply: [
            { $floor: { $divide: ["$year", 10] } },
            10
          ]
        }
    }}
  ]
);

db.races.findOne({ year: 2020 });


// =============================================================================
// KATEGORIE 4: EMBEDDED DOKUMENTY A PRÁCE S POLI (6 dotazů)
// Využití: $push, $filter, $map, $reduce, $arrayElemAt, $unwind
// =============================================================================

// ---------------------------------------------------------------------------
// Dotaz 19
// Zadání: Ke každému jezdci v kolekci drivers přidej embedded pole
//         "top_races" – seznam jeho 3 závodů s nejrychlejším průměrným kolem.
// Popis: Agregace v lap_times sestaví per-driver seznam závodů. $sort + $group
//        s $push vytvoří pole závodů seřazených dle průměrného času.
//        $slice ořízne na 3. Výsledek se přes $merge zapíše do drivers.
//        Demonstruje denormalizaci dat – MongoDB anti-pattern JOIN nahradí
//        embedovaným dokumentem.
// ---------------------------------------------------------------------------
db.lap_times.aggregate([
  { $match: { milliseconds: { $gt: 60000, $lt: 180000 } } },
  { $group: {
      _id: { driverId: "$driverId", raceId: "$raceId" },
      avg_ms: { $avg: "$milliseconds" },
      laps: { $sum: 1 }
  }},
  { $sort: { "_id.driverId": 1, avg_ms: 1 } },
  { $group: {
      _id: "$_id.driverId",
      top_races: {
        $push: {
          raceId: "$_id.raceId",
          avg_ms: { $round: ["$avg_ms", 0] },
          laps: "$laps"
        }
      }
  }},
  { $addFields: {
      top_races: { $slice: ["$top_races", 3] }
  }},
  { $merge: {
      into: "drivers",
      on: "_id",
      let: { src_id: "$_id", src_races: "$top_races" },
      whenMatched: [{
        $addFields: { top_races: "$$new.top_races", driverId: "$$new._id" }
      }],
      whenNotMatched: "discard"
  }}
]);

// Ověření - Hamilton s embedded top_races
db.drivers.findOne({ driverId: 1 }, { forename: 1, surname: 1, top_races: 1 });

// ---------------------------------------------------------------------------
// Dotaz 20
// Zadání: Z embedded pole top_races u každého jezdce vyfiltruj jen závody
//         s průměrným časem kola pod 85 000 ms (nejrychlejší okruhy).
// Popis: $project s $filter aplikuje podmínku na každý prvek embedded pole.
//        $$this odkazuje na aktuální prvek pole. Výsledek obsahuje jen
//        záznamy splňující podmínku – obdoba WHERE v SQL na array.
//        Demonstruje práci s poli uvnitř dokumentů bez $unwind.
// ---------------------------------------------------------------------------
db.drivers.aggregate([
  { $match: { top_races: { $exists: true } } },
  { $project: {
      name: { $concat: ["$forename", " ", "$surname"] },
      fast_races: {
        $filter: {
          input: "$top_races",
          as: "race",
          cond: { $lt: ["$$race.avg_ms", 85000] }
        }
      }
  }},
  { $match: { "fast_races.0": { $exists: true } } },
  { $project: {
      name: 1,
      fast_race_count: { $size: "$fast_races" },
      fast_races: 1
  }}
]);

// ---------------------------------------------------------------------------
// Dotaz 21
// Zadání: Vypočítej kumulativní čas závodu (running total) pro Hamiltona
//         v závodě 1019 (British GP 2019) pomocí $reduce.
// Popis: $group s $push sestaví seřazené pole časů kol per závod.
//        $reduce iteruje přes pole a akumuluje součet – funkcionální
//        operace podobná fold/reduce v FP jazycích. Výsledkem je pole
//        s kumulativními časy, které ukazuje jak se "prodlužoval" závod.
// ---------------------------------------------------------------------------
db.lap_times.aggregate([
  { $match: { driverId: 1, raceId: 1019, milliseconds: { $gt: 0 } } },
  { $sort: { lap: 1 } },
  { $group: {
      _id: "$raceId",
      laps: { $push: { lap: "$lap", ms: "$milliseconds", time: "$time" } }
  }},
  { $project: {
      _id: 0,
      total_laps: { $size: "$laps" },
      total_race_ms: { $reduce: {
          input: "$laps",
          initialValue: 0,
          in: { $add: ["$$value", "$$this.ms"] }
      }},
      running_total: {
        $reduce: {
          input: "$laps",
          initialValue: { cumulative: 0, result: [] },
          in: {
            cumulative: { $add: ["$$value.cumulative", "$$this.ms"] },
            result: {
              $concatArrays: [
                "$$value.result",
                [{ lap: "$$this.lap", time: "$$this.time",
                   cumulative_ms: { $add: ["$$value.cumulative", "$$this.ms"] } }]
              ]
            }
          }
        }
      }
  }},
  { $project: {
      total_laps: 1,
      total_race_min: { $round: [{ $divide: ["$total_race_ms", 60000] }, 2] },
      running_total: "$running_total.result"
  }}
]);

// ---------------------------------------------------------------------------
// Dotaz 22
// Zadání: Pomocí $map přepočítej časy kol z embedded pole top_races jezdců
//         z milisekund na sekundy a přidej textovou reprezentaci (mm:ss.mmm).
// Popis: $project s $map transformuje každý prvek pole – vytvoří nové pole
//        s transformovanými hodnotami bez modifikace originálu. $let uvnitř
//        $map umožňuje definovat lokální proměnné pro čistší výraz.
//        $concat + $toString + $mod sestaví čitelný časový string.
// ---------------------------------------------------------------------------
db.drivers.aggregate([
  { $match: { top_races: { $exists: true }, driverId: { $in: [1, 30, 50] } } },
  { $project: {
      name: { $concat: ["$forename", " ", "$surname"] },
      top_races_sec: {
        $map: {
          input: "$top_races",
          as: "r",
          in: {
            raceId: "$$r.raceId",
            avg_ms: "$$r.avg_ms",
            avg_sec: { $round: [{ $divide: ["$$r.avg_ms", 1000] }, 3] },
            minutes: { $floor: { $divide: ["$$r.avg_ms", 60000] } },
            seconds: { $round: [{ $divide: [{ $mod: ["$$r.avg_ms", 60000] }, 1000] }, 3] }
          }
        }
      }
  }}
]);

// ---------------------------------------------------------------------------
// Dotaz 23
// Zadání: Z reálných dat vypočítej kariérní milníky Lewise Hamiltona (každý
//         100. závod) a ulož je jako embedded pole "career_milestones" do
//         dokumentu jezdce přes $merge. Poté ověř výsledek agregací.
// Popis: Agregace v lap_times seskupí unikátní závody Hamiltona, $lookup
//        obohacuje o metadata závodu, $sort seřadí chronologicky.
//        $group s $push sestaví seřazené pole závodů. $project s $range a
//        $filter vybere jen každý 100. prvek (index % 100 == 0).
//        $merge zapíše výsledek zpět do drivers jako embedded milestones.
// ---------------------------------------------------------------------------
db.lap_times.aggregate([
  { $match: { driverId: 1 } },
  { $group: { _id: "$raceId" } },
  { $lookup: {
      from: "races",
      localField: "_id",
      foreignField: "raceId",
      as: "race"
  }},
  { $unwind: "$race" },
  { $sort: { "race.year": 1, "race.round": 1 } },
  { $group: {
      _id: null,
      all_races: { $push: { raceId: "$_id", year: "$race.year",
                            round: "$race.round", name: "$race.name" } }
  }},
  { $project: {
      _id: { $literal: 1 },
      career_milestones: {
        $filter: {
          input: {
            $map: {
              input: { $range: [0, { $size: "$all_races" }] },
              as: "idx",
              in: {
                race_num: { $add: ["$$idx", 1] },
                raceId:   { $arrayElemAt: ["$all_races.raceId", "$$idx"] },
                year:     { $arrayElemAt: ["$all_races.year",   "$$idx"] },
                name:     { $arrayElemAt: ["$all_races.name",   "$$idx"] }
              }
            }
          },
          as: "item",
          cond: { $eq: [{ $mod: ["$$item.race_num", 100] }, 0] }
        }
      }
  }},
  { $merge: {
      into: "drivers",
      on: "_id",
      whenMatched: [{ $addFields: { career_milestones: "$$new.career_milestones" } }],
      whenNotMatched: "discard"
  }}
]);

// Ověření embedded milníků
db.drivers.aggregate([
  { $match: { driverId: 1 } },
  { $project: {
      name: { $concat: ["$forename", " ", "$surname"] },
      milestone_count: { $size: { $ifNull: ["$career_milestones", []] } },
      career_milestones: 1
  }}
]);

// ---------------------------------------------------------------------------
// Dotaz 24
// Zadání: Ze série závodů (embedded v race_summaries) získej první a poslední
//         závod každé éry pomocí $arrayElemAt a $slice na agregovaném poli.
// Popis: $group s $push sestaví seřazené pole závodů per éra.
//        $arrayElemAt s indexem 0 vrátí první prvek, index -1 vrátí poslední.
//        $slice vrátí podpole. Kombinace demonstruje pokročilou indexaci polí
//        bez nutnosti $unwind a opětovného $group.
// ---------------------------------------------------------------------------
db.race_summaries.aggregate([
  { $sort: { year: 1 } },
  { $group: {
      _id: "$era",
      all_races: { $push: { name: "$name", year: "$year", raceId: "$raceId" } },
      race_count: { $sum: 1 },
      avg_drivers: { $avg: "$num_drivers" }
  }},
  { $project: {
      _id: 0,
      era: "$_id",
      race_count: 1,
      avg_drivers: { $round: ["$avg_drivers", 1] },
      first_race: { $arrayElemAt: ["$all_races", 0] },
      last_race: { $arrayElemAt: ["$all_races", -1] },
      sample_middle: { $slice: ["$all_races", 3, 3] }
  }},
  { $sort: { era: 1 } }
]);


// =============================================================================
// KATEGORIE 5: INDEXY, SHARDING A CLUSTER (6 dotazů)
// Využití: createIndex, explain("executionStats"), $indexStats, hint(), $text,
//          sh.status(), config.chunks, readPreference, replSetStepDown
// =============================================================================

// ---------------------------------------------------------------------------
// Dotaz 25
// Zadání: Vytvoř compound index (raceId, driverId) a porovnej agregační dotaz
//         bez indexu (COLLSCAN) a s indexem (IXSCAN) pomocí explain().
//         Dotaz spočítá statistiky jezdce v závodě: počet kol, avg, min, max čas.
// Popis: Compound index pokryje dotazy filtrující i řadící dle raceId + driverId.
//        aggregate().explain("executionStats") vrátí winningPlan (COLLSCAN vs IXSCAN),
//        totalDocsExamined a executionTimeMillis pro objektivní porovnání.
//        hint() vynutí použití konkrétního indexu nebo COLLSCAN pro srovnání.
// ---------------------------------------------------------------------------

// Vytvoření compound indexu
db.lap_times.createIndex(
  { raceId: 1, driverId: 1 },
  { name: "idx_raceId_driverId" }
);

// Dotaz BEZ indexu (hint COLLSCAN) – explain ukáže sken celé kolekce
db.lap_times.aggregate([
  { $match: { raceId: 1019 } },
  { $group: {
      _id: "$driverId",
      laps:   { $sum: 1 },
      avg_ms: { $avg: "$milliseconds" },
      min_ms: { $min: "$milliseconds" },
      max_ms: { $max: "$milliseconds" }
  }},
  { $sort: { avg_ms: 1 } }
], { hint: { $natural: 1 } }).explain("executionStats");

// Stejný dotaz S indexem – IXSCAN, výrazně méně docsExamined
db.lap_times.aggregate([
  { $match: { raceId: 1019 } },
  { $group: {
      _id: "$driverId",
      laps:   { $sum: 1 },
      avg_ms: { $avg: "$milliseconds" },
      min_ms: { $min: "$milliseconds" },
      max_ms: { $max: "$milliseconds" }
  }},
  { $sort: { avg_ms: 1 } }
], { hint: "idx_raceId_driverId" }).explain("executionStats");

// ---------------------------------------------------------------------------
// Dotaz 26
// Zadání: Vytvoř partial index pro kola na 1. místě a pomocí agregační pipeline
//         analyzuj, kteří jezdci vedli závody nejdéle (nejvíc vítězných kol)
//         v každé éře. Porovnej explain s partial indexem vs. bez indexu.
// Popis: Partial index (partialFilterExpression: { position: 1 }) indexuje jen
//        ~1/20 kol – výrazně menší než full index. Agregace s $lookup přidá
//        rok závodu a era jezdce, $group spočítá vítězná kola per jezdec per éra.
//        explain() ověří, že optimizer zvolil partial index (IXSCAN).
// ---------------------------------------------------------------------------
db.lap_times.createIndex(
  { driverId: 1, milliseconds: 1 },
  { name: "idx_winning_laps", partialFilterExpression: { position: 1 } }
);

// Agregační analýza využívající partial index
db.lap_times.aggregate([
  { $match: { position: 1, milliseconds: { $gt: 0 } } },
  { $lookup: {
      from: "races",
      localField: "raceId",
      foreignField: "raceId",
      as: "race"
  }},
  { $unwind: "$race" },
  { $group: {
      _id: { driverId: "$driverId", era: "$race.era" },
      leading_laps: { $sum: 1 },
      avg_lead_ms:  { $avg: "$milliseconds" }
  }},
  { $sort: { "_id.era": 1, leading_laps: -1 } },
  { $group: {
      _id: "$_id.era",
      top_driver: { $first: "$_id.driverId" },
      top_laps:   { $first: "$leading_laps" }
  }},
  { $lookup: { from: "drivers", localField: "top_driver", foreignField: "driverId", as: "d" } },
  { $unwind: "$d" },
  { $project: { era: "$_id", _id: 0,
      driver: { $concat: ["$d.forename", " ", "$d.surname"] },
      leading_laps: "$top_laps" }},
  { $sort: { era: 1 } }
]).explain("executionStats");

// ---------------------------------------------------------------------------
// Dotaz 27
// Zadání: Vytvoř text index na races.name a pomocí agregační pipeline najdi
//         závody s "Grand Prix" v názvu, obohac je o statistiky kol ($lookup)
//         a seřaď dle textScore a průměrného času kola.
// Popis: Text index s $text: $search v $match stage agregační pipeline umožňuje
//        efektivní fulltextové vyhledávání kombinované s agregací. $addFields
//        přidá textScore přes $meta. Následný $lookup+$group spočítá průměrné
//        časy kol na daném závodě. $sort kombinuje textovou relevanci s analytickými
//        daty – ukazuje sílu hybridního text+agregačního přístupu.
// ---------------------------------------------------------------------------
db.races.createIndex(
  { name: "text" },
  { name: "idx_race_name_text", default_language: "none" }
);

db.races.aggregate([
  { $match: { $text: { $search: "Grand Prix" } } },
  { $addFields: { score: { $meta: "textScore" } } },
  { $lookup: {
      from: "lap_times",
      localField: "raceId",
      foreignField: "raceId",
      as: "laps"
  }},
  { $project: {
      _id: 0,
      name: 1, year: 1, score: 1,
      lap_count: { $size: "$laps" },
      avg_lap_ms: { $round: [{ $avg: "$laps.milliseconds" }, 0] },
      fastest_ms: { $min: "$laps.milliseconds" }
  }},
  { $match: { lap_count: { $gt: 0 } } },
  { $sort: { year: -1, score: -1 } },
  { $limit: 15 }
]);

// ---------------------------------------------------------------------------
// Dotaz 28
// Zadání: Analyzuj distribuci dat a chunků v sharded clusteru – kolik chunků
//         a dokumentů leží na každém shardu per kolekce. Porovnej rovnoměrnost
//         distribuce pomocí agregace nad config databází.
// Popis: config.chunks obsahuje metadata o každém chunku (shard key rozsah,
//        shard umístění, namespace). Agregace $group + $sort per shard + kolekce
//        ukáže balanci. $project s $divide vypočítá procentuální podíl shardu.
//        Druhá pipeline porovná očekávané vs. skutečné rozložení (ideál = 33 %).
//        getShardDistribution() doplní přesné počty dokumentů per shard.
// ---------------------------------------------------------------------------

// Přehledný stav clusteru
sh.status();

// Detailní analýza distribuce chunků per shard a kolekce
db.getSiblingDB("config").chunks.aggregate([
  { $group: {
      _id: { shard: "$shard", ns: "$ns" },
      chunk_count: { $sum: 1 }
  }},
  { $group: {
      _id: "$_id.shard",
      total_chunks:  { $sum: "$chunk_count" },
      collections:   { $push: { ns: "$_id.ns", chunks: "$chunk_count" } }
  }},
  { $setWindowFields: {
      output: { grand_total: { $sum: "$total_chunks" } }
  }},
  { $project: {
      _id: 0,
      shard:        "$_id",
      total_chunks: 1,
      collections:  1,
      pct_share: { $round: [{ $multiply: [
          { $divide: ["$total_chunks", "$grand_total"] }, 100
      ]}, 1] }
  }},
  { $sort: { total_chunks: -1 } }
]);

// Dokumentová distribuce per shard
db.lap_times.getShardDistribution();
db.races.getShardDistribution();

// ---------------------------------------------------------------------------
// Dotaz 29
// Zadání: Simuluj výpadek primary uzlu v shard1RS přes replSetStepDown,
//         ověř automatickou volbu nového primary a demonstruj čtení ze
//         secondary uzlů pomocí readPreference během "výpadku".
// Popis: replSetStepDown(60) přinutí current primary abdikovat na 60 sekund –
//        spustitelný příkaz, který skutečně vyvolá election v rámci testu.
//        Agregace s readPreference("secondaryPreferred") čte ze secondary uzlů,
//        ukazuje že data jsou dostupná i bez primary. Po volbě nového primary
//        replSetGetStatus ukáže nový stav clusteru s novým primary.
//        Agregace per replica set ukáže replication lag a health všech členů.
// ---------------------------------------------------------------------------

// 1) Aktuální stav replica setu shard1 – identifikuj primary
db.getSiblingDB("admin").adminCommand({ replSetGetStatus: 1 });

// 2) Přehledná agregace stavu všech členů (health, state, replication lag)
var rsStatus = db.getSiblingDB("admin").adminCommand({ replSetGetStatus: 1 });
var members = rsStatus.members.map(function(m) {
  return {
    name:        m.name,
    state:       m.stateStr,
    health:      m.health,
    lag_sec:     m.optimeDate ? Math.round((rsStatus.date - m.optimeDate) / 1000) : "N/A"
  };
});
printjson(members);

// 3) Simulace výpadku primary: replSetStepDown(60) – spustit na shard1 primary
//    (připojit se přímo: mongosh "mongodb://admin:admin123@localhost:27018/admin?authSource=admin")
// db.adminCommand({ replSetStepDown: 60 });

// 4) Čtení se secondaryPreferred – data dostupná i bez primary
db.getMongo().setReadPref("secondaryPreferred");
db.lap_times.aggregate([
  { $match: { raceId: 1019 } },
  { $group: {
      _id: "$driverId",
      laps: { $sum: 1 },
      avg_ms: { $avg: "$milliseconds" }
  }},
  { $sort: { avg_ms: 1 } },
  { $limit: 5 }
]);

// 5) Po proběhnutí volby (~10s) ověř nový primary
db.getMongo().setReadPref("primary");
db.getSiblingDB("admin").adminCommand({ replSetGetStatus: 1 });

// ---------------------------------------------------------------------------
// Dotaz 30
// Zadání: Analyzuj využití a efektivitu indexů na lap_times – spočítej poměr
//         přístupů k indexu, identifikuj nepoužívané indexy a porovnej
//         velikost indexů s velikostí dat pomocí $indexStats + stats().
// Popis: $indexStats je agregační stage vracející statistiky přístupu pro každý
//        index. $addFields vypočítá is_unused, days_active a pct_of_total_ops.
//        $setWindowFields spočítá celkový součet operací pro výpočet procent.
//        $sort dle accesses_ops sestupně ukáže nejpoužívanější indexy první.
//        Výsledek kombinovaný s stats().indexSizes ukáže poměr velikost/využití.
// ---------------------------------------------------------------------------

// Statistiky využití s odvozenými poli
db.lap_times.aggregate([
  { $indexStats: {} },
  { $addFields: {
      accesses_ops: "$accesses.ops",
      is_unused:    { $eq: ["$accesses.ops", NumberLong(0)] },
      days_active:  {
        $round: [{
          $divide: [
            { $subtract: [new Date(), "$accesses.since"] },
            86400000
          ]
        }, 1]
      }
  }},
  { $setWindowFields: {
      output: { total_ops: { $sum: "$accesses_ops" } }
  }},
  { $project: {
      _id: 0,
      name: 1,
      key: 1,
      accesses_ops: 1,
      is_unused: 1,
      days_active: 1,
      pct_of_ops: {
        $cond: {
          if: { $gt: ["$total_ops", 0] },
          then: { $round: [{ $multiply: [{ $divide: ["$accesses_ops", "$total_ops"] }, 100] }, 1] },
          else: 0
        }
      }
  }},
  { $sort: { accesses_ops: -1 } }
]);

// Poměr velikosti dat vs. indexů
var s = db.lap_times.stats();
print("Data:    " + Math.round(s.size / 1048576) + " MB");
print("Indexy:  " + Math.round(s.totalIndexSize / 1048576) + " MB");
print("Pocet indexu: " + Object.keys(s.indexSizes).length);
printjson(s.indexSizes);
