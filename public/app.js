class PipeBurstAnalyzer {
    constructor() {
        this.viewer = null;
        this.tileset = null;
        this.selectedPipe = null;
        this.highlightedFeature = null;
        this.valveEntities = [];
        this.originalColor = null;
        this.apiBase = '/api';

        this.mode = 'burst';
        this.currentSourceValveId = null;
        this.waterSimulationData = null;
        this.waterEntities = [];
        this.rippleEntities = [];
        this.heatmapEntities = [];
        this.originalPipeEntities = new Map();

        this.isPlaying = false;
        this.currentTime = 0;
        this.playSpeed = 1.0;
        this.flowSpeed = 1.5;
        this.showHeatmap = true;
        this.showRipple = true;
        this.animationFrame = null;
        this.lastFrameTime = null;

        this.maxPressure = 1.0;
        this.minPressure = 0.0;
    }

    async init() {
        Cesium.Ion.defaultAccessToken = 'YOUR_CESIUM_ION_TOKEN';

        this.viewer = new Cesium.Viewer('cesiumContainer', {
            terrainProvider: Cesium.createWorldTerrain(),
            animation: false,
            timeline: false,
            baseLayerPicker: false,
            geocoder: false,
            homeButton: true,
            sceneModePicker: true,
            navigationHelpButton: false,
            fullscreenButton: false,
            infoBox: false,
            selectionIndicator: false
        });

        this.viewer.scene.globe.depthTestAgainstTerrain = true;
        this.viewer.scene.screenSpaceCameraController.enableCollisionDetection = true;

        await this.loadTileset();
        this.setupClickHandler();
        this.loadPipeOverlay();
        this.updateStatus('系统就绪 - 点击管线进行爆管分析');
    }

    async loadTileset() {
        try {
            this.tileset = await Cesium.Cesium3DTileset.fromUrl(
                './tileset/tileset.json',
                {
                    maximumScreenSpaceError: 2,
                    maximumMemoryUsage: 512
                }
            );
            this.viewer.scene.primitives.add(this.tileset);
            this.tileset.style = new Cesium.Cesium3DTileStyle({
                color: {
                    conditions: [
                        ["true", "color('white', 0.8)"]
                    ]
                }
            });
            this.updateStatus('3D Tileset 加载完成');
        } catch (err) {
            console.warn('3D Tileset 加载失败，使用管线叠加层模式:', err.message);
            this.updateStatus('3D Tileset 不可用，使用管线叠加层模式');
        }
    }

    async loadPipeOverlay() {
        try {
            const camera = this.viewer.camera;
            const rect = camera.computeViewRectangle();
            let pipesUrl = `${this.apiBase}/pipes`;
            let valvesUrl = `${this.apiBase}/valves`;

            if (rect) {
                const bbox = [
                    Cesium.Math.toDegrees(rect.west),
                    Cesium.Math.toDegrees(rect.south),
                    Cesium.Math.toDegrees(rect.east),
                    Cesium.Math.toDegrees(rect.north)
                ].join(',');
                pipesUrl += `?bbox=${bbox}`;
                valvesUrl += `?bbox=${bbox}`;
            }

            const [pipesResp, valvesResp] = await Promise.all([
                fetch(pipesUrl),
                fetch(valvesUrl)
            ]);
            const pipes = await pipesResp.json();
            const valves = await valvesResp.json();

            for (const pipe of pipes) {
                if (!pipe.geojson) continue;
                const geojson = JSON.parse(pipe.geojson);
                const positions = this.geojsonToCartesian(geojson);

                const entity = this.viewer.entities.add({
                    id: `pipe_overlay_${pipe.tileset_feature_id}`,
                    name: pipe.name,
                    polyline: {
                        positions: positions,
                        width: 6,
                        material: new Cesium.PolylineGlowMaterialProperty({
                            glowPower: 0.2,
                            color: Cesium.Color.CYAN
                        }),
                        clampToGround: false
                    },
                    properties: {
                        type: 'pipe',
                        pipeId: pipe.id,
                        featureId: pipe.tileset_feature_id,
                        name: pipe.name,
                        material: pipe.material,
                        diameter: pipe.diameter,
                        depth: pipe.depth,
                        pressureZone: pipe.pressure_zone
                    }
                });

                this.originalPipeEntities.set(pipe.tileset_feature_id, {
                    material: entity.polyline.material.getValue(Cesium.JulianDate.now()),
                    width: entity.polyline.width.getValue(Cesium.JulianDate.now())
                });
            }

            for (const valve of valves) {
                if (!valve.geojson) continue;
                const geojson = JSON.parse(valve.geojson);
                const position = this.geojsonPointToCartesian(geojson);

                this.viewer.entities.add({
                    id: `valve_overlay_${valve.tileset_feature_id}`,
                    name: valve.name,
                    position: position,
                    point: {
                        pixelSize: 12,
                        color: Cesium.Color.GREEN,
                        outlineColor: Cesium.Color.WHITE,
                        outlineWidth: 2,
                        disableDepthTestDistance: Number.POSITIVE_INFINITY
                    },
                    label: {
                        text: valve.name,
                        font: '12px sans-serif',
                        fillColor: Cesium.Color.WHITE,
                        outlineColor: Cesium.Color.BLACK,
                        outlineWidth: 2,
                        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
                        pixelOffset: new Cesium.Cartesian2(0, -15),
                        disableDepthTestDistance: Number.POSITIVE_INFINITY
                    },
                    properties: {
                        type: 'valve',
                        valveId: valve.id,
                        featureId: valve.tileset_feature_id
                    }
                });
            }

            this.viewer.camera.flyTo({
                destination: Cesium.Cartesian3.fromDegrees(116.3935, 39.9060, 500),
                orientation: {
                    heading: Cesium.Math.toRadians(0),
                    pitch: Cesium.Math.toRadians(-45),
                    roll: 0
                }
            });
        } catch (err) {
            console.error('加载管线叠加层失败:', err);
            this.updateStatus('加载管线数据失败');
        }
    }

    setMode(mode) {
        this.mode = mode;
        this.stopWaterSimulation();
        this.clearHighlights();
        this.clearAnalysisResult();
        this.clearWaterVisualization();

        const modeIndicator = document.getElementById('modeIndicator');
        const timeBar = document.getElementById('timeControlBar');
        const heatmapLegend = document.getElementById('heatmapLegend');

        if (mode === 'water') {
            modeIndicator.classList.add('visible');
            this.updateStatus('💧 水流模拟模式 - 请点击阀门选择水源');
        } else {
            modeIndicator.classList.remove('visible');
            timeBar.classList.remove('visible');
            heatmapLegend.classList.remove('visible');
            this.updateStatus('系统就绪 - 点击管线进行爆管分析');
        }
    }

    setupClickHandler() {
        const handler = new Cesium.ScreenSpaceEventHandler(this.viewer.scene.canvas);

        handler.setInputAction((click) => {
            this.clearHighlights();
            this.clearAnalysisResult();

            const pickedObject = this.viewer.scene.pick(click.position);

            if (Cesium.defined(pickedObject)) {
                this.handlePickedObject(pickedObject, click.position);
            } else {
                if (this.mode === 'burst') {
                    this.updateStatus('系统就绪 - 点击管线进行爆管分析');
                } else {
                    this.updateStatus('💧 水流模拟模式 - 请点击阀门选择水源');
                }
            }
        }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
    }

    handlePickedObject(pickedObject, position) {
        if (this.mode === 'water') {
            this.handleWaterModePick(pickedObject);
            return;
        }

        if (pickedObject.primitive === this.tileset && pickedObject.content) {
            const featureId = this.getTilesetFeatureId(pickedObject);
            if (featureId) {
                this.highlightTilesetFeature(pickedObject);
                this.performBurstAnalysis(featureId);
                return;
            }
        }

        if (pickedObject.id && pickedObject.id.properties) {
            const props = pickedObject.id.properties;
            const type = props.type?.getValue?.() || props.type;

            if (type === 'pipe') {
                const featureId = props.featureId?.getValue?.() || props.featureId;
                this.highlightOverlayPipe(featureId);
                this.performBurstAnalysis(featureId);
                return;
            }
        }

        this.updateStatus('请点击一根管线');
    }

    handleWaterModePick(pickedObject) {
        if (pickedObject.id && pickedObject.id.properties) {
            const props = pickedObject.id.properties;
            const type = props.type?.getValue?.() || props.type;

            if (type === 'valve') {
                const valveId = props.valveId?.getValue?.() || props.valveId;
                const valveName = props.name?.getValue?.() || '阀门';
                this.highlightSourceValve(valveId);
                this.loadWaterSimulation(valveId, valveName);
                return;
            }
        }

        this.updateStatus('💧 水流模拟模式 - 请点击阀门选择水源');
    }

    highlightSourceValve(valveId) {
        this.clearWaterVisualization();

        const sourceValveEntity = this.viewer.entities.getById(`valve_overlay_valve_V00${valveId}`) ||
                                 this.viewer.entities.getById(`valve_overlay_${valveId}`);

        if (sourceValveEntity) {
            sourceValveEntity.point.color = new Cesium.ConstantProperty(Cesium.Color.CYAN);
            sourceValveEntity.point.pixelSize = new Cesium.ConstantProperty(18);
            sourceValveEntity.point.outlineColor = new Cesium.ConstantProperty(Cesium.Color.WHITE);
            sourceValveEntity.point.outlineWidth = new Cesium.ConstantProperty(3);

            this.waterEntities.push({
                type: 'source_valve',
                entity: sourceValveEntity,
                originalColor: Cesium.Color.GREEN,
                originalPixelSize: 12,
                originalOutlineWidth: 2
            });
        }
    }

    async loadWaterSimulation(valveId, valveName) {
        this.currentSourceValveId = valveId;
        this.updateStatus(`💧 正在计算 ${valveName} 的水流扩散...`);

        try {
            const resp = await fetch(
                `${this.apiBase}/valve/${valveId}/water-flow-simulation?flowSpeed=${this.flowSpeed}`
            );

            if (!resp.ok) {
                this.updateStatus('水流模拟失败');
                return;
            }

            this.waterSimulationData = await resp.json();

            if (!this.waterSimulationData.pipes || this.waterSimulationData.pipes.length === 0) {
                this.updateStatus('该阀门下游无连接管线');
                return;
            }

            this.currentTime = 0;
            this.maxPressure = this.waterSimulationData.initial_pressure;
            this.minPressure = Math.min(
                ...this.waterSimulationData.pipes.map(p => Math.max(0, p.pressure_end))
            );

            this.setupTimeControl();
            this.createHeatmapEntities();
            this.updateVisualization();

            document.getElementById('timeControlBar').classList.add('visible');
            if (this.showHeatmap) {
                document.getElementById('heatmapLegend').classList.add('visible');
            }

            this.updateStatus(
                `💧 ${valveName} | 管线: ${this.waterSimulationData.pipes.length} | 阀门: ${this.waterSimulationData.affected_valves.length} | 时长: ${this.waterSimulationData.total_duration}s`
            );
        } catch (err) {
            console.error('水流模拟请求失败:', err);
            this.updateStatus('水流模拟请求失败，请检查后端服务');
        }
    }

    setupTimeControl() {
        const totalDuration = this.waterSimulationData.total_duration;
        const slider = document.getElementById('timeSlider');
        const timeTotal = document.getElementById('timeTotal');
        const timeCurrent = document.getElementById('timeCurrent');

        slider.max = totalDuration;
        slider.value = 0;
        timeTotal.textContent = totalDuration.toFixed(1);
        timeCurrent.textContent = '0.0';
    }

    createHeatmapEntities() {
        this.clearHeatmapEntities();

        for (const pipeData of this.waterSimulationData.pipes) {
            const featureId = pipeData.tileset_feature_id;
            const originalEntity = this.viewer.entities.getById(`pipe_overlay_${featureId}`);

            if (!originalEntity || !pipeData.samples || pipeData.samples.length < 2) continue;

            for (let i = 0; i < pipeData.samples.length - 1; i++) {
                const sample1 = pipeData.samples[i];
                const sample2 = pipeData.samples[i + 1];

                const positions = [
                    Cesium.Cartesian3.fromDegrees(sample1.lon, sample1.lat, sample1.z),
                    Cesium.Cartesian3.fromDegrees(sample2.lon, sample2.lat, sample2.z)
                ];

                const entity = this.viewer.entities.add({
                    id: `heatmap_${pipeData.pipe_id}_${i}`,
                    polyline: {
                        positions: positions,
                        width: 12,
                        material: this.createHeatmapMaterial(
                            (sample1.pressure + sample2.pressure) / 2,
                            sample1.arrival_time,
                            sample2.arrival_time
                        ),
                        clampToGround: false,
                        show: false
                    },
                    properties: {
                        type: 'heatmap_segment',
                        pipe_id: pipeData.pipe_id,
                        segment_index: i,
                        sample_start: sample1,
                        sample_end: sample2,
                        avg_pressure: (sample1.pressure + sample2.pressure) / 2,
                        arrival_start: sample1.arrival_time,
                        arrival_end: sample2.arrival_time
                    }
                });

                this.heatmapEntities.push(entity);
            }
        }
    }

    createHeatmapMaterial(avgPressure, arrivalStart, arrivalEnd) {
        const color = this.getPressureColor(avgPressure);
        return new Cesium.ConstantProperty(
            new Cesium.ColorMaterialProperty(color).getValue(Cesium.JulianDate.now())
        );
    }

    getPressureColor(pressure) {
        const ratio = this.maxPressure > this.minPressure
            ? Math.max(0, Math.min(1, (pressure - this.minPressure) / (this.maxPressure - this.minPressure)))
            : 0.5;

        let r, g, b;

        if (ratio < 0.2) {
            r = 33; g = 150; b = 243;
        } else if (ratio < 0.4) {
            const t = (ratio - 0.2) / 0.2;
            r = Math.round(3 + t * 48);
            g = Math.round(169 + t * 44);
            b = Math.round(244 - t * 194);
        } else if (ratio < 0.6) {
            const t = (ratio - 0.4) / 0.2;
            r = Math.round(76 + t * 179);
            g = Math.round(175 + t * 60);
            b = Math.round(80 + t * 39);
        } else if (ratio < 0.8) {
            const t = (ratio - 0.6) / 0.2;
            r = Math.round(255 - t * 1);
            g = Math.round(235 - t * 83);
            b = Math.round(59 + t * 21);
        } else {
            r = 244; g = 67; b = 54;
        }

        return new Cesium.Color(r / 255, g / 255, b / 255, 0.9);
    }

    updateVisualization() {
        if (!this.waterSimulationData) return;

        const t = this.currentTime;

        for (const entity of this.heatmapEntities) {
            const props = entity.properties;
            const arrivalStart = props.arrival_start?.getValue?.();
            const arrivalEnd = props.arrival_end?.getValue?.();
            const avgPressure = props.avg_pressure?.getValue?.();

            if (arrivalStart !== undefined && t >= arrivalEnd) {
                entity.polyline.show = new Cesium.ConstantProperty(this.showHeatmap);
                if (this.showHeatmap) {
                    const color = this.getPressureColor(avgPressure);
                    entity.polyline.material = new Cesium.ConstantProperty(
                        new Cesium.ColorMaterialProperty(color).getValue(Cesium.JulianDate.now())
                    );
                }
            } else {
                entity.polyline.show = new Cesium.ConstantProperty(false);
            }
        }

        if (this.showRipple) {
            this.updateRippleEffect(t);
        } else {
            this.clearRippleEffect();
        }

        document.getElementById('timeCurrent').textContent = t.toFixed(1);
        document.getElementById('timeSlider').value = t;
    }

    updateRippleEffect(currentTime) {
        this.clearRippleEffect();

        for (const pipeData of this.waterSimulationData.pipes) {
            if (!pipeData.samples || pipeData.samples.length < 2) continue;

            const arrivalStart = pipeData.arrival_start;
            const arrivalEnd = pipeData.arrival_end;

            if (currentTime < arrivalStart || currentTime > arrivalEnd + 2) continue;

            const progress = currentTime < arrivalEnd
                ? (currentTime - arrivalStart) / (arrivalEnd - arrivalStart)
                : 1.0;

            for (let i = 0; i < pipeData.samples.length - 1; i++) {
                const sample1 = pipeData.samples[i];
                const sample2 = pipeData.samples[i + 1];

                const segmentProgress = Math.max(0, Math.min(1,
                    (progress * pipeData.length - sample1.distance) / (sample2.distance - sample1.distance + 0.001)
                ));

                if (segmentProgress > 0 && segmentProgress <= 1) {
                    const lon = sample1.lon + (sample2.lon - sample1.lon) * segmentProgress;
                    const lat = sample1.lat + (sample2.lat - sample1.lat) * segmentProgress;
                    const z = sample1.z + (sample2.z - sample1.z) * segmentProgress;
                    const position = Cesium.Cartesian3.fromDegrees(lon, lat, z);

                    const wavePhase = (currentTime * 2) % 1.0;
                    const waveSize = 2 + wavePhase * 8;
                    const waveAlpha = 1.0 - wavePhase;

                    const rippleEntity = this.viewer.entities.add({
                        position: position,
                        ellipse: {
                            semiMinorAxis: waveSize,
                            semiMajorAxis: waveSize,
                            material: new Cesium.Color(0, 229, 255, waveAlpha * 0.6),
                            outline: true,
                            outlineColor: new Cesium.Color(0, 229, 255, waveAlpha),
                            outlineWidth: 2
                        },
                        point: {
                            pixelSize: 8 + wavePhase * 6,
                            color: new Cesium.Color(0, 229, 255, waveAlpha),
                            outlineColor: Cesium.Color.WHITE,
                            outlineWidth: 2,
                            disableDepthTestDistance: Number.POSITIVE_INFINITY
                        }
                    });

                    this.rippleEntities.push(rippleEntity);
                }
            }
        }
    }

    clearRippleEffect() {
        for (const entity of this.rippleEntities) {
            this.viewer.entities.remove(entity);
        }
        this.rippleEntities = [];
    }

    clearHeatmapEntities() {
        for (const entity of this.heatmapEntities) {
            this.viewer.entities.remove(entity);
        }
        this.heatmapEntities = [];
    }

    clearWaterVisualization() {
        this.stopWaterSimulation();
        this.clearRippleEffect();
        this.clearHeatmapEntities();

        for (const item of this.waterEntities) {
            if (item.type === 'source_valve' && item.entity) {
                item.entity.point.color = new Cesium.ConstantProperty(item.originalColor);
                item.entity.point.pixelSize = new Cesium.ConstantProperty(item.originalPixelSize);
                item.entity.point.outlineWidth = new Cesium.ConstantProperty(item.originalOutlineWidth);
            }
        }
        this.waterEntities = [];

        for (const [featureId, original] of this.originalPipeEntities) {
            const entity = this.viewer.entities.getById(`pipe_overlay_${featureId}`);
            if (entity) {
                entity.polyline.material = original.material;
                entity.polyline.width = original.width;
                entity.polyline.show = new Cesium.ConstantProperty(true);
            }
        }

        this.waterSimulationData = null;
        this.currentSourceValveId = null;
        this.currentTime = 0;
    }

    togglePlay() {
        if (!this.waterSimulationData) return;

        this.isPlaying = !this.isPlaying;
        const btn = document.getElementById('btnPlay');

        if (this.isPlaying) {
            btn.textContent = '⏸';
            btn.classList.add('playing');
            this.lastFrameTime = performance.now();
            this.animationLoop();
        } else {
            btn.textContent = '▶';
            btn.classList.remove('playing');
            if (this.animationFrame) {
                cancelAnimationFrame(this.animationFrame);
                this.animationFrame = null;
            }
        }
    }

    animationLoop() {
        if (!this.isPlaying || !this.waterSimulationData) return;

        const now = performance.now();
        const delta = (now - this.lastFrameTime) / 1000;
        this.lastFrameTime = now;

        this.currentTime += delta * this.playSpeed;

        if (this.currentTime > this.waterSimulationData.total_duration + 2) {
            this.currentTime = this.waterSimulationData.total_duration + 2;
            this.isPlaying = false;
            document.getElementById('btnPlay').textContent = '▶';
            document.getElementById('btnPlay').classList.remove('playing');
            this.updateStatus('💧 水流扩散完成');
        }

        this.updateVisualization();

        if (this.isPlaying) {
            this.animationFrame = requestAnimationFrame(() => this.animationLoop());
        }
    }

    stopWaterSimulation() {
        this.isPlaying = false;
        if (this.animationFrame) {
            cancelAnimationFrame(this.animationFrame);
            this.animationFrame = null;
        }
        const btn = document.getElementById('btnPlay');
        if (btn) {
            btn.textContent = '▶';
            btn.classList.remove('playing');
        }
    }

    restartSimulation() {
        if (!this.waterSimulationData) return;
        this.currentTime = 0;
        this.updateVisualization();
        if (!this.isPlaying) {
            this.togglePlay();
        }
    }

    seekTo(time) {
        if (!this.waterSimulationData) return;
        this.currentTime = Math.max(0, Math.min(this.waterSimulationData.total_duration + 2, time));
        this.updateVisualization();
    }

    getTilesetFeatureId(pickedObject) {
        const feature = pickedObject.content?.getFeature?.(pickedObject.tileset?.index);
        if (feature) {
            const propertyIds = feature.getPropertyIds();
            for (const id of propertyIds) {
                const propId = feature.getProperty(id);
                if (typeof propId === 'string' && propId.startsWith('pipe_')) {
                    return propId;
                }
            }
        }
        return null;
    }

    highlightTilesetFeature(pickedObject) {
        if (this.highlightedFeature) {
            this.highlightedFeature.color = this.originalColor || Cesium.Color.WHITE;
        }

        const feature = pickedObject.content?.getFeature?.(pickedObject.tileset?.index);
        if (feature) {
            this.highlightedFeature = feature;
            this.originalColor = feature.color;
            feature.color = Cesium.Color.RED.withAlpha(0.9);
        }
    }

    highlightOverlayPipe(featureId) {
        const entity = this.viewer.entities.getById(`pipe_overlay_${featureId}`);
        if (entity) {
            this.selectedPipe = entity;
            entity.polyline.material = new Cesium.ConstantProperty(Cesium.Color.RED);
            entity.polyline.width = new Cesium.ConstantProperty(10);
        }
    }

    async performBurstAnalysis(featureId) {
        this.updateStatus('正在分析爆管影响...');

        try {
            const analysisResp = await fetch(`${this.apiBase}/pipe/${featureId}/burst-analysis`);
            if (!analysisResp.ok) {
                this.updateStatus('爆管分析失败');
                return;
            }
            const analysis = await analysisResp.json();

            this.displayAnalysisResult(analysis.pipe, analysis);
            this.highlightAffectedValves(analysis.affected_valves);
            this.updateStatus(
                `爆管分析完成 - ${analysis.pipe.name} | 上游阀门: ${analysis.upstream_count} | 下游阀门: ${analysis.downstream_count} | 总计: ${analysis.total_affected}`
            );
        } catch (err) {
            console.error('爆管分析请求失败:', err);
            this.updateStatus('爆管分析请求失败，请检查后端服务');
        }
    }

    highlightAffectedValves(valves) {
        for (const valve of valves) {
            if (!valve.geojson) continue;
            const geojson = JSON.parse(valve.geojson);
            const position = this.geojsonPointToCartesian(geojson);

            const color = valve.direction === 'upstream'
                ? Cesium.Color.ORANGE
                : Cesium.Color.YELLOW;

            const entity = this.viewer.entities.add({
                id: `affected_valve_${valve.id}`,
                name: valve.name,
                position: position,
                point: {
                    pixelSize: 20,
                    color: color,
                    outlineColor: Cesium.Color.RED,
                    outlineWidth: 3,
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                },
                label: {
                    text: `${valve.name}\n(${valve.direction === 'upstream' ? '上游' : '下游'})`,
                    font: '14px sans-serif',
                    fillColor: color,
                    outlineColor: Cesium.Color.BLACK,
                    outlineWidth: 2,
                    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                    verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
                    pixelOffset: new Cesium.Cartesian2(0, -20),
                    disableDepthTestDistance: Number.POSITIVE_INFINITY
                },
                ellipse: {
                    semiMinorAxis: 5,
                    semiMajorAxis: 5,
                    material: color.withAlpha(0.3),
                    outline: true,
                    outlineColor: color
                },
                properties: {
                    type: 'affected_valve',
                    valveId: valve.id,
                    direction: valve.direction
                }
            });

            this.valveEntities.push(entity);
        }
    }

    displayAnalysisResult(pipe, analysis) {
        const panel = document.getElementById('analysisPanel');
        const content = document.getElementById('analysisContent');

        let html = `
            <div class="pipe-info">
                <h3>🔧 爆管管线</h3>
                <table>
                    <tr><td>名称</td><td>${pipe.name}</td></tr>
                    <tr><td>材质</td><td>${pipe.material || '-'}</td></tr>
                    <tr><td>管径</td><td>${pipe.diameter || '-'} mm</td></tr>
                    <tr><td>管长</td><td>${pipe.length || '-'} m</td></tr>
                    <tr><td>埋深</td><td>${pipe.depth || '-'} m</td></tr>
                    <tr><td>压力区</td><td>${pipe.pressure_zone || '-'}</td></tr>
                </table>
            </div>
            <div class="analysis-summary">
                <div class="stat-card upstream">
                    <span class="stat-num">${analysis.upstream_count}</span>
                    <span class="stat-label">上游阀门</span>
                </div>
                <div class="stat-card downstream">
                    <span class="stat-num">${analysis.downstream_count}</span>
                    <span class="stat-label">下游阀门</span>
                </div>
                <div class="stat-card total">
                    <span class="stat-num">${analysis.total_affected}</span>
                    <span class="stat-label">受影响总计</span>
                </div>
            </div>
            <div class="valve-list">
                <h3>🔴 受影响阀门列表</h3>
        `;

        for (const valve of analysis.affected_valves) {
            const dirLabel = valve.direction === 'upstream' ? '上游' : '下游';
            const dirClass = valve.direction === 'upstream' ? 'upstream' : 'downstream';
            html += `
                <div class="valve-item ${dirClass}">
                    <span class="valve-dir">${dirLabel}</span>
                    <span class="valve-name">${valve.name}</span>
                    <span class="valve-type">${valve.valve_type || '-'}</span>
                    <button onclick="analyzer.toggleValve(${valve.id}, '${valve.status}')">
                        ${valve.status === 'open' ? '关闭阀门' : '开启阀门'}
                    </button>
                </div>
            `;
        }

        html += '</div>';
        content.innerHTML = html;
        panel.classList.add('visible');
    }

    async toggleValve(valveId, currentStatus) {
        const newStatus = currentStatus === 'open' ? 'closed' : 'open';
        try {
            const resp = await fetch(`${this.apiBase}/valve/${valveId}/status`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: newStatus })
            });
            if (resp.ok) {
                this.updateStatus(`阀门状态已更新为: ${newStatus === 'open' ? '开启' : '关闭'}`);
                if (this.selectedPipe) {
                    const featureId = this.selectedPipe.properties.featureId?.getValue?.()
                        || this.selectedPipe.properties.featureId;
                    if (featureId) {
                        this.clearHighlights();
                        this.clearAnalysisResult();
                        this.performBurstAnalysis(featureId);
                    }
                }
            }
        } catch (err) {
            console.error('更新阀门状态失败:', err);
        }
    }

    clearHighlights() {
        if (this.highlightedFeature) {
            this.highlightedFeature.color = this.originalColor || Cesium.Color.WHITE;
            this.highlightedFeature = null;
            this.originalColor = null;
        }

        if (this.selectedPipe) {
            const featureId = this.selectedPipe.properties.featureId?.getValue?.()
                || this.selectedPipe.properties.featureId;
            const original = this.originalPipeEntities.get(featureId);
            if (original) {
                this.selectedPipe.polyline.material = original.material;
                this.selectedPipe.polyline.width = original.width;
            }
            this.selectedPipe = null;
        }
    }

    clearAnalysisResult() {
        for (const entity of this.valveEntities) {
            this.viewer.entities.remove(entity);
        }
        this.valveEntities = [];

        const panel = document.getElementById('analysisPanel');
        panel.classList.remove('visible');
    }

    geojsonToCartesian(geojson) {
        const positions = [];
        const coords = geojson.coordinates;
        for (const coord of coords) {
            positions.push(Cesium.Cartesian3.fromDegrees(coord[0], coord[1], coord[2] || 0));
        }
        return positions;
    }

    geojsonPointToCartesian(geojson) {
        const coord = geojson.coordinates;
        return Cesium.Cartesian3.fromDegrees(coord[0], coord[1], coord[2] || 0);
    }

    updateStatus(message) {
        const el = document.getElementById('statusBar');
        if (el) {
            el.textContent = message;
        }
    }
}

let analyzer;
document.addEventListener('DOMContentLoaded', () => {
    analyzer = new PipeBurstAnalyzer();
    analyzer.init();
});
