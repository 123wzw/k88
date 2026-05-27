CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgRouting;

DROP TABLE IF EXISTS pipe_valve_relation;
DROP TABLE IF EXISTS pipe_connection;
DROP TABLE IF EXISTS valve;
DROP TABLE IF EXISTS pipe;

CREATE TABLE pipe (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    material VARCHAR(50),
    diameter NUMERIC(10, 2),
    length NUMERIC(10, 2),
    depth NUMERIC(10, 2),
    pressure_zone VARCHAR(50),
    status VARCHAR(20) DEFAULT 'normal',
    geom GEOMETRY(LineStringZ, 4326),
    tileset_feature_id VARCHAR(100)
);

CREATE TABLE valve (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    valve_type VARCHAR(50),
    diameter NUMERIC(10, 2),
    status VARCHAR(20) DEFAULT 'open',
    geom GEOMETRY(PointZ, 4326),
    tileset_feature_id VARCHAR(100)
);

CREATE TABLE pipe_connection (
    id SERIAL PRIMARY KEY,
    from_pipe_id INTEGER REFERENCES pipe(id),
    to_pipe_id INTEGER REFERENCES pipe(id),
    valve_id INTEGER REFERENCES valve(id),
    connection_type VARCHAR(20) DEFAULT 'direct'
);

CREATE TABLE pipe_valve_relation (
    id SERIAL PRIMARY KEY,
    pipe_id INTEGER REFERENCES pipe(id),
    valve_id INTEGER REFERENCES valve(id),
    direction VARCHAR(10) NOT NULL,
    distance NUMERIC(10, 2)
);

CREATE INDEX idx_pipe_geom ON pipe USING GIST(geom);
CREATE INDEX idx_valve_geom ON valve USING GIST(geom);
CREATE INDEX idx_pvr_pipe ON pipe_valve_relation(pipe_id);
CREATE INDEX idx_pvr_valve ON pipe_valve_relation(valve_id);
CREATE INDEX idx_pipe_tileset ON pipe(tileset_feature_id);
CREATE INDEX idx_valve_tileset ON valve(tileset_feature_id);
CREATE INDEX idx_pc_from ON pipe_connection(from_pipe_id);
CREATE INDEX idx_pc_to ON pipe_connection(to_pipe_id);
CREATE INDEX idx_pc_from_to ON pipe_connection(from_pipe_id, to_pipe_id);
CREATE INDEX idx_pc_to_from ON pipe_connection(to_pipe_id, from_pipe_id);
CREATE INDEX idx_pipe_geom_nd ON pipe USING GIST(geom gist_geometry_ops_nd);
CREATE INDEX idx_valve_geom_nd ON valve USING GIST(geom gist_geometry_ops_nd);
CREATE INDEX idx_pvr_pipe_dir ON pipe_valve_relation(pipe_id, direction);
CREATE INDEX idx_pvr_valve_dir ON pipe_valve_relation(valve_id, direction);
CREATE INDEX idx_pipe_status ON pipe(pressure_zone, status);

INSERT INTO pipe (name, material, diameter, length, depth, pressure_zone, status, geom, tileset_feature_id) VALUES
('水管-W001', '铸铁', 300, 120.5, 2.0, 'A区', 'normal',
 ST_GeomFromText('LINESTRING Z(116.3910 39.9060 0, 116.3920 39.9065 -2, 116.3930 39.9070 -2, 116.3940 39.9075 0)', 4326), 'pipe_W001'),
('水管-W002', '球墨铸铁', 200, 85.3, 2.5, 'A区', 'normal',
 ST_GeomFromText('LINESTRING Z(116.3940 39.9075 0, 116.3945 39.9085 -2.5, 116.3950 39.9095 -2.5, 116.3955 39.9105 0)', 4326), 'pipe_W002'),
('水管-W003', 'PE', 150, 60.0, 1.8, 'B区', 'normal',
 ST_GeomFromText('LINESTRING Z(116.3920 39.9065 -2, 116.3925 39.9055 -1.8, 116.3930 39.9045 -1.8)', 4326), 'pipe_W003'),
('水管-W004', '铸铁', 250, 95.0, 2.2, 'B区', 'normal',
 ST_GeomFromText('LINESTRING Z(116.3930 39.9070 -2, 116.3935 39.9080 -2.2, 116.3940 39.9090 -2.2)', 4326), 'pipe_W004'),
('水管-W005', '球墨铸铁', 200, 70.0, 2.0, 'A区', 'normal',
 ST_GeomFromText('LINESTRING Z(116.3950 39.9095 -2.5, 116.3960 39.9098 -2, 116.3970 39.9100 -2)', 4326), 'pipe_W005'),
('水管-W006', 'PE', 100, 45.0, 1.5, 'C区', 'normal',
 ST_GeomFromText('LINESTRING Z(116.3935 39.9080 -2.2, 116.3940 39.9088 -1.5, 116.3945 39.9095 -1.5)', 4326), 'pipe_W006');

INSERT INTO valve (name, valve_type, diameter, status, geom, tileset_feature_id) VALUES
('阀门-V001', '闸阀', 300, 'open',
 ST_GeomFromText('POINT Z(116.3920 39.9065 -2)', 4326), 'valve_V001'),
('阀门-V002', '蝶阀', 200, 'open',
 ST_GeomFromText('POINT Z(116.3940 39.9075 0)', 4326), 'valve_V002'),
('阀门-V003', '闸阀', 150, 'open',
 ST_GeomFromText('POINT Z(116.3930 39.9045 -1.8)', 4326), 'valve_V003'),
('阀门-V004', '球阀', 250, 'open',
 ST_GeomFromText('POINT Z(116.3930 39.9070 -2)', 4326), 'valve_V004'),
('阀门-V005', '蝶阀', 200, 'open',
 ST_GeomFromText('POINT Z(116.3950 39.9095 -2.5)', 4326), 'valve_V005'),
('阀门-V006', '闸阀', 200, 'open',
 ST_GeomFromText('POINT Z(116.3970 39.9100 -2)', 4326), 'valve_V006'),
('阀门-V007', '球阀', 100, 'open',
 ST_GeomFromText('POINT Z(116.3945 39.9095 -1.5)', 4326), 'valve_V007'),
('阀门-V008', '闸阀', 300, 'open',
 ST_GeomFromText('POINT Z(116.3910 39.9060 0)', 4326), 'valve_V008');

INSERT INTO pipe_connection (from_pipe_id, to_pipe_id, valve_id, connection_type) VALUES
(1, 2, 2, 'direct'),
(1, 3, 1, 'direct'),
(1, 4, 4, 'direct'),
(2, 5, 5, 'direct'),
(4, 6, 7, 'direct');

INSERT INTO pipe_valve_relation (pipe_id, valve_id, direction, distance) VALUES
(1, 8, 'upstream', 0),
(1, 1, 'downstream', 120.5),
(1, 2, 'downstream', 120.5),
(1, 4, 'downstream', 60.0),
(2, 2, 'upstream', 0),
(2, 5, 'downstream', 85.3),
(3, 1, 'upstream', 0),
(3, 3, 'downstream', 60.0),
(4, 4, 'upstream', 0),
(4, 7, 'downstream', 95.0),
(5, 5, 'upstream', 0),
(5, 6, 'downstream', 70.0),
(6, 7, 'upstream', 0);
