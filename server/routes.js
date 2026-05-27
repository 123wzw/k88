const express = require('express');
const router = express.Router();
const db = require('./db');

const MAX_TRAVERSAL_DEPTH = 50;
const DEFAULT_FLOW_SPEED = 1.5;
const DEFAULT_SAMPLE_DENSITY = 5;
const PRESSURE_ATTENUATION = 0.005;

router.get('/pipe/:featureId', async (req, res) => {
    try {
        const { featureId } = req.params;
        const result = await db.query(
            `SELECT id, name, material, diameter, length, depth, pressure_zone, status,
                    tileset_feature_id,
                    ST_AsGeoJSON(geom) as geojson
             FROM pipe WHERE tileset_feature_id = $1`,
            [featureId]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: '未找到对应管线' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        console.error('查询管线失败:', err);
        res.status(500).json({ error: '查询管线失败' });
    }
});

router.get('/pipe/:pipeId/affected-valves', async (req, res) => {
    try {
        const pipeId = parseInt(req.params.pipeId, 10);
        if (isNaN(pipeId)) {
            return res.status(400).json({ error: '无效的管线ID' });
        }

        const result = await db.query(
            `WITH RECURSIVE downstream_traverse AS (
                SELECT $1::int AS pipe_id, 0 AS depth
                UNION ALL
                SELECT pc.to_pipe_id, dt.depth + 1
                FROM pipe_connection pc
                INNER JOIN downstream_traverse dt ON pc.from_pipe_id = dt.pipe_id
                WHERE dt.depth < $2
            ),
            upstream_traverse AS (
                SELECT $1::int AS pipe_id, 0 AS depth
                UNION ALL
                SELECT pc.from_pipe_id, ut.depth + 1
                FROM pipe_connection pc
                INNER JOIN upstream_traverse ut ON pc.to_pipe_id = ut.pipe_id
                WHERE ut.depth < $2
            ),
            downstream_pipes AS (
                SELECT DISTINCT pipe_id FROM downstream_traverse
            ),
            upstream_pipes AS (
                SELECT DISTINCT pipe_id FROM upstream_traverse
            ),
            downstream_valves AS (
                SELECT DISTINCT ON (v.id)
                    v.id, v.name, v.valve_type, v.diameter, v.status,
                    v.tileset_feature_id,
                    'downstream' AS direction,
                    pvr.distance,
                    ST_AsGeoJSON(v.geom) AS geojson
                FROM pipe_valve_relation pvr
                INNER JOIN valve v ON v.id = pvr.valve_id
                INNER JOIN downstream_pipes dp ON dp.pipe_id = pvr.pipe_id
                WHERE pvr.direction = 'downstream'
                ORDER BY v.id, pvr.distance
            ),
            upstream_valves AS (
                SELECT DISTINCT ON (v.id)
                    v.id, v.name, v.valve_type, v.diameter, v.status,
                    v.tileset_feature_id,
                    'upstream' AS direction,
                    pvr.distance,
                    ST_AsGeoJSON(v.geom) AS geojson
                FROM pipe_valve_relation pvr
                INNER JOIN valve v ON v.id = pvr.valve_id
                INNER JOIN upstream_pipes up ON up.pipe_id = pvr.pipe_id
                WHERE pvr.direction = 'upstream'
                ORDER BY v.id, pvr.distance
            ),
            all_valves AS (
                SELECT * FROM downstream_valves
                UNION ALL
                SELECT * FROM upstream_valves
            ),
            deduped_valves AS (
                SELECT DISTINCT ON (id) *
                FROM all_valves
                ORDER BY id, distance
            )
            SELECT * FROM deduped_valves
            ORDER BY direction, distance`,
            [pipeId, MAX_TRAVERSAL_DEPTH]
        );

        const valves = result.rows;
        const upstreamCount = valves.filter(v => v.direction === 'upstream').length;
        const downstreamCount = valves.filter(v => v.direction === 'downstream').length;

        res.json({
            pipe_id: pipeId,
            affected_valves: valves,
            upstream_count: upstreamCount,
            downstream_count: downstreamCount,
            total_affected: valves.length
        });
    } catch (err) {
        console.error('爆管分析失败:', err);
        res.status(500).json({ error: '爆管分析失败' });
    }
});

router.get('/pipe/:featureId/burst-analysis', async (req, res) => {
    try {
        const { featureId } = req.params;

        const pipeResult = await db.query(
            `SELECT id, name, material, diameter, length, depth, pressure_zone, status,
                    tileset_feature_id,
                    ST_AsGeoJSON(geom) AS geojson
             FROM pipe WHERE tileset_feature_id = $1`,
            [featureId]
        );

        if (pipeResult.rows.length === 0) {
            return res.status(404).json({ error: '未找到对应管线' });
        }

        const pipe = pipeResult.rows[0];
        const pipeId = pipe.id;

        const valveResult = await db.query(
            `WITH RECURSIVE downstream_traverse AS (
                SELECT $1::int AS pipe_id, 0 AS depth
                UNION ALL
                SELECT pc.to_pipe_id, dt.depth + 1
                FROM pipe_connection pc
                INNER JOIN downstream_traverse dt ON pc.from_pipe_id = dt.pipe_id
                WHERE dt.depth < $2
            ),
            upstream_traverse AS (
                SELECT $1::int AS pipe_id, 0 AS depth
                UNION ALL
                SELECT pc.from_pipe_id, ut.depth + 1
                FROM pipe_connection pc
                INNER JOIN upstream_traverse ut ON pc.to_pipe_id = ut.pipe_id
                WHERE ut.depth < $2
            ),
            downstream_pipes AS (
                SELECT DISTINCT pipe_id FROM downstream_traverse
            ),
            upstream_pipes AS (
                SELECT DISTINCT pipe_id FROM upstream_traverse
            ),
            downstream_valves AS (
                SELECT DISTINCT ON (v.id)
                    v.id, v.name, v.valve_type, v.diameter, v.status,
                    v.tileset_feature_id,
                    'downstream' AS direction,
                    pvr.distance,
                    ST_AsGeoJSON(v.geom) AS geojson
                FROM pipe_valve_relation pvr
                INNER JOIN valve v ON v.id = pvr.valve_id
                INNER JOIN downstream_pipes dp ON dp.pipe_id = pvr.pipe_id
                WHERE pvr.direction = 'downstream'
                ORDER BY v.id, pvr.distance
            ),
            upstream_valves AS (
                SELECT DISTINCT ON (v.id)
                    v.id, v.name, v.valve_type, v.diameter, v.status,
                    v.tileset_feature_id,
                    'upstream' AS direction,
                    pvr.distance,
                    ST_AsGeoJSON(v.geom) AS geojson
                FROM pipe_valve_relation pvr
                INNER JOIN valve v ON v.id = pvr.valve_id
                INNER JOIN upstream_pipes up ON up.pipe_id = pvr.pipe_id
                WHERE pvr.direction = 'upstream'
                ORDER BY v.id, pvr.distance
            ),
            all_valves AS (
                SELECT * FROM downstream_valves
                UNION ALL
                SELECT * FROM upstream_valves
            ),
            deduped_valves AS (
                SELECT DISTINCT ON (id) *
                FROM all_valves
                ORDER BY id, distance
            )
            SELECT * FROM deduped_valves
            ORDER BY direction, distance`,
            [pipeId, MAX_TRAVERSAL_DEPTH]
        );

        const valves = valveResult.rows;
        const upstreamCount = valves.filter(v => v.direction === 'upstream').length;
        const downstreamCount = valves.filter(v => v.direction === 'downstream').length;

        res.json({
            pipe: pipe,
            pipe_id: pipeId,
            affected_valves: valves,
            upstream_count: upstreamCount,
            downstream_count: downstreamCount,
            total_affected: valves.length
        });
    } catch (err) {
        console.error('爆管分析失败:', err);
        res.status(500).json({ error: '爆管分析失败' });
    }
});

router.get('/pipe/spatial/:featureId/nearby-valves', async (req, res) => {
    try {
        const { featureId } = req.params;
        const radius = parseFloat(req.query.radius) || 50;

        const pipeResult = await db.query(
            `SELECT id, ST_AsGeoJSON(geom) AS geojson FROM pipe WHERE tileset_feature_id = $1`,
            [featureId]
        );

        if (pipeResult.rows.length === 0) {
            return res.status(404).json({ error: '未找到对应管线' });
        }

        const valveResult = await db.query(
            `SELECT v.id, v.name, v.valve_type, v.diameter, v.status,
                    v.tileset_feature_id,
                    ST_Distance(p.geom::geography, v.geom::geography) AS distance_m,
                    ST_AsGeoJSON(v.geom) AS geojson
             FROM pipe p
             CROSS JOIN LATERAL (
                 SELECT v2.*, ST_Distance(p.geom::geography, v2.geom::geography) AS dist
                 FROM valve v2
                 WHERE ST_DWithin(p.geom::geography, v2.geom::geography, $2)
                 ORDER BY dist
             ) v
             WHERE p.tileset_feature_id = $1
             ORDER BY v.dist`,
            [featureId, radius]
        );

        res.json({
            pipe_feature_id: featureId,
            radius_m: radius,
            nearby_valves: valveResult.rows
        });
    } catch (err) {
        console.error('空间邻近查询失败:', err);
        res.status(500).json({ error: '空间邻近查询失败' });
    }
});

router.get('/valves', async (req, res) => {
    try {
        const bbox = req.query.bbox;
        let query, params;

        if (bbox) {
            const [minLon, minLat, maxLon, maxLat] = bbox.split(',').map(Number);
            query = `SELECT id, name, valve_type, diameter, status, tileset_feature_id,
                            ST_AsGeoJSON(geom) as geojson
                     FROM valve
                     WHERE geom && ST_MakeEnvelope($1, $2, $3, $4, 4326)
                     ORDER BY id`;
            params = [minLon, minLat, maxLon, maxLat];
        } else {
            query = `SELECT id, name, valve_type, diameter, status, tileset_feature_id,
                            ST_AsGeoJSON(geom) as geojson
                     FROM valve ORDER BY id`;
            params = [];
        }

        const result = await db.query(query, params);
        res.json(result.rows);
    } catch (err) {
        console.error('查询阀门列表失败:', err);
        res.status(500).json({ error: '查询阀门列表失败' });
    }
});

router.get('/pipes', async (req, res) => {
    try {
        const bbox = req.query.bbox;
        const zone = req.query.zone;
        let query, params = [];
        let conditions = [];
        let paramIdx = 1;

        if (bbox) {
            const [minLon, minLat, maxLon, maxLat] = bbox.split(',').map(Number);
            conditions.push(`geom && ST_MakeEnvelope($${paramIdx++}, $${paramIdx++}, $${paramIdx++}, $${paramIdx++}, 4326)`);
            params.push(minLon, minLat, maxLon, maxLat);
        }

        if (zone) {
            conditions.push(`pressure_zone = $${paramIdx++}`);
            params.push(zone);
        }

        const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

        query = `SELECT id, name, material, diameter, length, depth, pressure_zone, status,
                        tileset_feature_id,
                        ST_AsGeoJSON(geom) as geojson
                 FROM pipe ${where} ORDER BY id`;

        const result = await db.query(query, params);
        res.json(result.rows);
    } catch (err) {
        console.error('查询管线列表失败:', err);
        res.status(500).json({ error: '查询管线列表失败' });
    }
});

router.put('/valve/:valveId/status', async (req, res) => {
    try {
        const valveId = parseInt(req.params.valveId, 10);
        const { status } = req.body;
        if (!['open', 'closed'].includes(status)) {
            return res.status(400).json({ error: '状态必须为 open 或 closed' });
        }
        const result = await db.query(
            `UPDATE valve SET status = $1 WHERE id = $2 RETURNING id, name, status`,
            [status, valveId]
        );
        if (result.rows.length === 0) {
            return res.status(404).json({ error: '未找到对应阀门' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        console.error('更新阀门状态失败:', err);
        res.status(500).json({ error: '更新阀门状态失败' });
    }
});

router.get('/valve/:valveId/water-flow-simulation', async (req, res) => {
    try {
        const valveId = parseInt(req.params.valveId, 10);
        const flowSpeed = parseFloat(req.query.flowSpeed) || DEFAULT_FLOW_SPEED;
        const sampleDensity = parseInt(req.query.sampleDensity) || DEFAULT_SAMPLE_DENSITY;
        const initialPressure = parseFloat(req.query.pressure) || 1.0;

        if (isNaN(valveId)) {
            return res.status(400).json({ error: '无效的阀门ID' });
        }

        const valveResult = await db.query(
            `SELECT id, name, valve_type, diameter, status,
                    ST_AsGeoJSON(geom) AS geojson
             FROM valve WHERE id = $1`,
            [valveId]
        );

        if (valveResult.rows.length === 0) {
            return res.status(404).json({ error: '未找到对应阀门' });
        }

        const sourceValve = valveResult.rows[0];

        const pipeResult = await db.query(
            `WITH RECURSIVE downstream_traverse AS (
                SELECT 
                    p.id AS pipe_id, 
                    p.length, 
                    p.name, 
                    p.tileset_feature_id,
                    p.diameter,
                    p.material,
                    ST_AsGeoJSON(p.geom) AS geojson,
                    0 AS depth,
                    CAST(p.length / $2 AS NUMERIC(10,2)) AS arrival_start,
                    CAST(0 AS NUMERIC(10,2)) AS arrival_end,
                    CAST($3 AS NUMERIC(10,2)) AS pressure_at_start,
                    CAST($3 - (p.length * $4) AS NUMERIC(10,2)) AS pressure_at_end,
                    ARRAY[p.id] AS path
                FROM pipe_valve_relation pvr
                JOIN pipe p ON p.id = pvr.pipe_id
                WHERE pvr.valve_id = $1 
                  AND pvr.direction = 'downstream'
                UNION ALL
                SELECT 
                    p.id AS pipe_id,
                    p.length,
                    p.name,
                    p.tileset_feature_id,
                    p.diameter,
                    p.material,
                    ST_AsGeoJSON(p.geom) AS geojson,
                    dt.depth + 1 AS depth,
                    CAST(dt.arrival_end + (p.length / $2) AS NUMERIC(10,2)) AS arrival_start,
                    CAST(dt.arrival_end AS NUMERIC(10,2)) AS arrival_end,
                    CAST(dt.pressure_at_end AS NUMERIC(10,2)) AS pressure_at_start,
                    CAST(dt.pressure_at_end - (p.length * $4) AS NUMERIC(10,2)) AS pressure_at_end,
                    dt.path || p.id AS path
                FROM pipe_connection pc
                JOIN pipe p ON p.id = pc.to_pipe_id
                JOIN downstream_traverse dt ON dt.pipe_id = pc.from_pipe_id
                WHERE dt.depth < $5
                  AND p.id <> ALL(dt.path)
            )
            SELECT 
                pipe_id, name, length, tileset_feature_id, diameter, material,
                geojson, depth, arrival_start, arrival_end,
                pressure_at_start, pressure_at_end,
                path
            FROM downstream_traverse
            ORDER BY arrival_end, depth`,
            [valveId, flowSpeed, initialPressure, PRESSURE_ATTENUATION, MAX_TRAVERSAL_DEPTH]
        );

        const pipes = pipeResult.rows;

        if (pipes.length === 0) {
            return res.json({
                source_valve: sourceValve,
                flow_speed: flowSpeed,
                initial_pressure: initialPressure,
                total_duration: 0,
                pipes: [],
                affected_valves: [],
                time_steps: []
            });
        }

        const pipeIds = pipes.map(p => p.pipe_id);
        const maxArrival = Math.max(...pipes.map(p => p.arrival_start + (p.length / flowSpeed)));
        const totalDuration = Math.ceil(maxArrival * 10) / 10;

        const affectedValvesResult = await db.query(
            `SELECT DISTINCT ON (v.id)
                v.id, v.name, v.valve_type, v.diameter, v.status,
                v.tileset_feature_id,
                pvr.direction,
                CAST(
                    COALESCE(
                        (SELECT arrival_start FROM downstream_traverse dt WHERE dt.pipe_id = pvr.pipe_id LIMIT 1),
                        0
                    ) + COALESCE(pvr.distance, 0) / $2 AS NUMERIC(10,2)
                ) AS arrival_time,
                ST_AsGeoJSON(v.geom) AS geojson
             FROM pipe_valve_relation pvr
             JOIN valve v ON v.id = pvr.valve_id
             WHERE pvr.pipe_id = ANY($1::int[])
               AND v.id <> $3
             ORDER BY v.id, arrival_time`,
            [pipeIds, flowSpeed, valveId]
        );

        const pipeFlowData = [];
        for (const pipe of pipes) {
            const geojson = JSON.parse(pipe.geojson);
            const coords = geojson.coordinates;
            const samples = [];
            const totalLen = parseFloat(pipe.length);
            const arrivalStart = parseFloat(pipe.arrival_end) || 0;

            let cumDist = 0;
            for (let i = 0; i < coords.length; i++) {
                if (i > 0) {
                    const dx = coords[i][0] - coords[i-1][0];
                    const dy = coords[i][1] - coords[i-1][1];
                    const dz = (coords[i][2] || 0) - (coords[i-1][2] || 0);
                    const segLen = Math.sqrt(dx*dx + dy*dy + dz*dz) * 111319;
                    cumDist += segLen;
                }

                const distRatio = totalLen > 0 ? Math.min(1, cumDist / totalLen) : 0;
                const arrivalTime = arrivalStart + (distRatio * totalLen / flowSpeed);
                const pressure = parseFloat(pipe.pressure_at_start) - (distRatio * totalLen * PRESSURE_ATTENUATION);

                samples.push({
                    index: i,
                    lon: coords[i][0],
                    lat: coords[i][1],
                    z: coords[i][2] || 0,
                    distance: Math.round(cumDist * 10) / 10,
                    arrival_time: Math.round(arrivalTime * 10) / 10,
                    pressure: Math.max(0, Math.round(pressure * 1000) / 1000),
                    flow_ratio: distRatio
                });
            }

            pipeFlowData.push({
                pipe_id: pipe.pipe_id,
                name: pipe.name,
                length: pipe.length,
                tileset_feature_id: pipe.tileset_feature_id,
                diameter: pipe.diameter,
                material: pipe.material,
                depth: pipe.depth,
                arrival_start: pipe.arrival_end || 0,
                arrival_end: arrivalStart + (totalLen / flowSpeed),
                pressure_start: pipe.pressure_at_start,
                pressure_end: Math.max(0, pipe.pressure_at_end),
                samples: samples,
                geojson: pipe.geojson,
                depth_level: pipe.depth
            });
        }

        const timeSteps = [];
        const step = 0.5;
        for (let t = 0; t <= totalDuration + step; t += step) {
            const tRound = Math.round(t * 10) / 10;
            timeSteps.push(tRound);
        }

        res.json({
            source_valve: sourceValve,
            flow_speed: flowSpeed,
            initial_pressure: initialPressure,
            pressure_attenuation: PRESSURE_ATTENUATION,
            total_duration: totalDuration,
            time_steps: timeSteps,
            pipes: pipeFlowData,
            affected_valves: affectedValvesResult.rows
        });
    } catch (err) {
        console.error('水流模拟失败:', err);
        res.status(500).json({ error: '水流模拟失败' });
    }
});

module.exports = router;
