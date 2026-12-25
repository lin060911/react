/* ============================================================
   recognize.js — 辨别反应测试 V2（按颜色 + 形状锁定目标图形）
   V2：先展示目标要求（约 1.1 秒）→ 要求消失与图形出现同帧发生，
       以该帧时间戳起表；目标属性袋抽均衡 / 干扰项去重 + 固定混入
       「同形异色 / 同色异形」易混项 / 渐进数量 / 谜底错选时高亮正确项 /
       9 色 × 10 种标志性 SVG 图形（统一画布居中、视觉等大）/
       整框可点 / 准确率与用时轨迹 / 复合评级 / 修复空成绩写入
   ============================================================ */
(function () {
    'use strict';

    var box      = RL.$('gameContainer');
    var timerEl  = RL.$('timer');
    var reqEl    = RL.$('reqPrompt');
    var flowTip  = RL.Tip(RL.$('flowTip'));
    var progress = RL.$('progress');
    var dotsEl   = RL.$('resultDots');
    var barsEl   = RL.$('timeBars');
    var gradeEl  = RL.$('gradeBadge');

    var currentAvgEl      = RL.$('currentAvg');
    var currentAccuracyEl = RL.$('currentAccuracy');
    var currentCountEl    = RL.$('currentCount');
    var bestAvgEl         = RL.$('bestAvg');
    var bestAccuracyEl    = RL.$('bestAccuracy');

    var SHAPES = [
        { name: '圆形',  path: 'M50 6a44 44 0 1 1 0 88a44 44 0 1 1 0-88Z' },
        { name: '圆环',  path: 'M50 6a44 44 0 1 1 0 88a44 44 0 1 1 0-88ZM50 25a25 25 0 1 0 0 50a25 25 0 1 0 0-50Z', rule: 'evenodd' },
        { name: '正方形', path: 'M16 8h68a8 8 0 0 1 8 8v68a8 8 0 0 1-8 8H16a8 8 0 0 1-8-8V16a8 8 0 0 1 8-8Z' },
        { name: '三角形', path: 'M50 6L95 92H5Z' },
        { name: '菱形',  path: 'M50 5L95 50 50 95 5 50Z' },
        { name: '五角星', path: 'M50 9.3L61.2 38.9L92.8 40.4L68.1 60.2L76.5 90.7L50 73.3L23.5 90.7L31.9 60.2L7.2 40.4L38.8 38.9Z' },
        { name: '心形',  path: 'M50 91C24 70 6 54 6 33 6 18 18 7 32 7c8 0 15 4 18 10 3-6 10-10 18-10 14 0 26 11 26 26 0 21-18 37-44 58Z' },
        { name: '十字',  path: 'M35 6h30v29h29v30H65v29H35V65H6V35h29Z' },
        { name: '盾牌',  path: 'M50 5L90 18V47c0 24-17 39-40 48C27 86 10 71 10 47V18Z' },
        { name: '水滴',  path: 'M50 5C50 5 15 38 15 61a35 35 0 0 0 70 0C85 38 50 5 50 5Z' }
    ];
    var COLORS = [
        { name: '红色', value: '#ff4d4d' },
        { name: '橙色', value: '#ff9538' },
        { name: '黄色', value: '#ffe84d' },
        { name: '绿色', value: '#3ee86b' },
        { name: '青色', value: '#2fd8e6' },
        { name: '蓝色', value: '#4b8dff' },
        { name: '紫色', value: '#b072ff' },
        { name: '粉色', value: '#ff6fbe' },
        { name: '白色', value: '#f2f4f8' }
    ];

    var TOTAL_ROUNDS = 15;
    var COOLDOWN = 420;
    var REQ_MS = 1100; // 目标要求展示时长（不参与计时，仅作记忆阶段）
    var GRADE_CUTS = [650, 850, 1100, 1500]; // S / A / B / C（正确时平均用时）

    var sw = RL.Stopwatch(timerEl);

    var playing = false;
    var cooling = false;
    var ended = false;
    var round = 0;
    var hitTimes = [];
    var marks = [];
    var hitCount = 0;
    var wrongCount = 0;
    var pending = null;
    var pendingCount = 0;
    var rafId = 0;
    var target = null;
    var lastTarget = null;
    var colorBag = null;
    var shapeBag = null;

    var best = {
        avg: RL.store.get('recognize.avg', 'discriminationBestAvg'),
        accuracy: RL.store.get('recognize.accuracy', 'discriminationBestAccuracy')
    };

    /* ---------- 渲染 ---------- */
    function renderCurrent() {
        currentAvgEl.textContent = RL.fmtMs(RL.avg(hitTimes));
        var acc = round > 0 ? (hitCount / round) * 100 : null;
        currentAccuracyEl.textContent = RL.fmtPct(acc);
        currentCountEl.textContent = round + ' / ' + TOTAL_ROUNDS;
        RL.bars(barsEl, hitTimes);
    }

    function renderBest() {
        bestAvgEl.textContent = RL.fmtMs(best.avg);
        bestAccuracyEl.textContent = RL.fmtPct(best.accuracy);
    }

    function shapeSize() {
        var w = box.clientWidth;
        if (w < 380) return 46;
        if (w < 620) return 62;
        return 84;
    }

    /* 渐进数量：前 5 组 4-6 个，中 5 组 5-7 个，后 5 组 6-8 个 */
    function shapesForRound() {
        if (round < 5) return RL.randInt(4, 6);
        if (round < 10) return RL.randInt(5, 7);
        return RL.randInt(6, 8);
    }

    /* 目标选择：颜色、形状各自袋抽，保证 15 组内分布均衡且不连出同一组合 */
    function pickTarget() {
        var color, shape, guard = 0;
        do {
            color = colorBag(lastTarget ? lastTarget.color : undefined);
            shape = shapeBag(lastTarget ? lastTarget.shape : undefined);
            guard++;
        } while (lastTarget && color.name === lastTarget.color.name &&
                 shape.name === lastTarget.shape.name && guard < 8);
        target = { color: color, shape: shape };
        lastTarget = target;
        return target;
    }

    /* 干扰项：组合唯一，并固定混入「同形异色」「同色异形」各 1 个 */
    function buildItems(tColor, tShape, count) {
        var items = [];
        var used = {};
        used[tColor.name + '|' + tShape.name] = true;

        function add(c, s) {
            items.push({ color: c, shape: s, correct: false });
            used[c.name + '|' + s.name] = true;
        }
        function pickOther(list, exclude) {
            var pool = list.filter(function (x) { return x.name !== exclude.name; });
            return RL.pick(pool);
        }

        if (count >= 4) {
            add(pickOther(COLORS, tColor), tShape);   // 同形异色
            add(tColor, pickOther(SHAPES, tShape));   // 同色异形
        }

        var guard = 0;
        while (items.length < count - 1 && guard < 600) {
            guard++;
            var c = RL.pick(COLORS), s = RL.pick(SHAPES);
            var k = c.name + '|' + s.name;
            if (used[k]) continue;
            add(c, s);
        }
        /* 极端兜底：逐一遍历组合补齐 */
        if (items.length < count - 1) {
            for (var ci = 0; ci < COLORS.length && items.length < count - 1; ci++) {
                for (var si = 0; si < SHAPES.length && items.length < count - 1; si++) {
                    var key = COLORS[ci].name + '|' + SHAPES[si].name;
                    if (!used[key]) add(COLORS[ci], SHAPES[si]);
                }
            }
        }

        RL.shuffle(items);
        var correctIndex = RL.randInt(0, items.length);
        items.splice(correctIndex, 0, { color: tColor, shape: tShape, correct: true });
        return items;
    }

    /* ---------- 一组 ---------- */
    function clearStage() {
        var nodes = box.querySelectorAll('.shape');
        for (var i = 0; i < nodes.length; i++) nodes[i].remove();
    }

    /* 统一 0..100 画布的 SVG 图形：所有图形共用同一尺寸方框、视觉居中且等大 */
    function shapeSvg(shape, color) {
        return '<svg viewBox="0 0 100 100" aria-hidden="true">' +
            '<path d="' + shape.path + '" fill="' + color.value + '" fill-rule="' + (shape.rule || 'nonzero') + '"></path>' +
            '</svg>';
    }

    function buildShape(shape, color, isCorrect) {
        var node = document.createElement('div');
        node.className = 'shape';
        node.dataset.correct = isCorrect ? 'true' : 'false';
        node.dataset.shape = shape.name;
        node.dataset.color = color.name;

        var size = shapeSize();
        node.style.width = size + 'px';
        node.style.height = size + 'px';
        node.innerHTML = shapeSvg(shape, color);
        return node;
    }

    /* 要求提示：仅白色纯文字（不展示图形预览 / 不染色），避免额外视觉线索；
       展示 REQ_MS 后与出题同帧消失 */
    function renderRequirement(t) {
        reqEl.innerHTML = '';
        var text = document.createElement('div');
        text.className = 'req-text';
        text.textContent = t.color.name + ' 的 ' + t.shape.name;
        reqEl.appendChild(text);
        reqEl.classList.add('show');
    }

    function hideRequirement() {
        reqEl.classList.remove('show');
        reqEl.innerHTML = '';
    }

    /* 阶段一：展示要求（清场 → 选目标 → 显示要求卡 → 停留 REQ_MS） */
    function showRequirement() {
        if (!playing || ended) return;
        cancelAnimationFrame(rafId);
        rafId = RL.onFrame(function () {
            if (!playing || ended) return;
            clearStage();
            pendingCount = shapesForRound();
            pickTarget();
            renderRequirement(target);

            progress.textContent = '第 ' + (round + 1) + ' / ' + TOTAL_ROUNDS + ' 组 · 记住目标';
            flowTip('记住目标要求，图形即将出现…', 'imp');

            clearTimeout(pending);
            pending = setTimeout(showRound, REQ_MS);
        });
    }

    /* 阶段二：要求消失 + 图形出现同帧完成，并以该帧时间戳起表 */
    function showRound() {
        if (!playing || ended) return;
        cancelAnimationFrame(rafId);
        rafId = RL.onFrame(function (ts) {
            if (!playing || ended) return;
            hideRequirement();
            clearStage();

            var count = pendingCount;
            var t = target;
            var items = buildItems(t.color, t.shape, count);
            var size = shapeSize();
            var pts = RL.scatter(box, count, size);

            flowTip('要求已消失，找出刚才的目标图形！', 'yellow');
            progress.textContent = '第 ' + (round + 1) + ' / ' + TOTAL_ROUNDS + ' 组 · 图形 ' + count + ' 个';

            for (var i = 0; i < count; i++) {
                var item = items[i];
                var node = buildShape(item.shape, item.color, item.correct);
                node.style.left = pts[i].x + 'px';
                node.style.top = pts[i].y + 'px';
                node.addEventListener('pointerdown', onClick);
                box.appendChild(node);
            }

            cooling = false;
            sw.start(ts);
        });
    }

    function onClick(e) {
        e.stopPropagation();
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (!playing || cooling || ended) return;
        cooling = true;

        var cost = sw.stop(RL.eventTime(e));
        var isCorrect = this.dataset.correct === 'true';
        this.classList.add(isCorrect ? 'correct' : 'wrong');

        round++;
        if (isCorrect) {
            hitTimes.push(cost);
            hitCount++;
            marks.push('ok');
            flowTip('正确！用时 ' + cost + ' ms', 'green');
            RL.sound.play('ok');
        } else {
            wrongCount++;
            marks.push('bad');
            /* 错选时同时高亮真正的目标，方便复盘 */
            var nodes = box.querySelectorAll('.shape');
            for (var i = 0; i < nodes.length; i++) {
                if (nodes[i].dataset.correct === 'true') nodes[i].classList.add('correct');
            }
            flowTip('错误！目标是 ' + target.color.name + '的' + target.shape.name, 'red');
            RL.sound.play('fail');
        }
        renderCurrent();
        RL.dots(dotsEl, marks);

        clearTimeout(pending);
        if (round >= TOTAL_ROUNDS) {
            pending = setTimeout(finish, COOLDOWN);
        } else {
            pending = setTimeout(showRequirement, COOLDOWN);
        }
    }

    /* ---------- 流程 ---------- */
    function startGame() {
        clearTimeout(pending);
        cancelAnimationFrame(rafId);
        playing = true;
        ended = false;
        cooling = true;
        round = 0;
        hitTimes = [];
        marks = [];
        hitCount = 0;
        wrongCount = 0;
        target = null;
        lastTarget = null;
        colorBag = RL.makeBag(COLORS);
        shapeBag = RL.makeBag(SHAPES);
        hideRequirement();
        clearStage();
        renderCurrent();
        RL.dots(dotsEl, []);
        RL.renderGrade(gradeEl, null);
        progress.textContent = '';
        flowTip('测试开始！先记住目标要求，再找出对应图形', 'yellow');
        RL.sound.play('start');
        pending = setTimeout(showRequirement, 420);
    }

    function finish() {
        clearTimeout(pending);
        playing = false;
        ended = true;
        cooling = false;
        hideRequirement();
        clearStage();
        sw.reset();

        var avg = RL.avg(hitTimes);
        var acc = (hitCount / TOTAL_ROUNDS) * 100;
        if (avg !== null) best.avg = RL.betterLower(best.avg, avg);
        best.accuracy = RL.betterHigher(best.accuracy, acc);
        /* 仅在有有效数值时写入，避免把空成绩存成 0 */
        if (best.avg !== null && best.avg !== undefined) RL.store.set('recognize.avg', Math.round(best.avg));
        if (best.accuracy !== null && best.accuracy !== undefined) RL.store.set('recognize.accuracy', Math.round(best.accuracy));
        renderBest();

        /* 复合评级：按正确时平均用时定档，再按准确率降档 */
        var g;
        if (avg === null) {
            g = RL.gradeAt(4);
        } else {
            g = RL.grade(avg, GRADE_CUTS);
            if (acc < 100) g = RL.gradeAt(g.index + 1);
            if (acc < 80) g = RL.gradeAt(g.index + 1);
        }
        RL.renderGrade(gradeEl, g);

        progress.textContent = '测试完成 · 准确率 ' + Math.round(acc) + '%（' + hitCount + ' / ' + TOTAL_ROUNDS + '）';
        flowTip(
            '测试结束！平均 ' + RL.fmtMs(avg) + ' · 准确率 ' + Math.round(acc) + '%' +
            (wrongCount ? ' · 错选 ' + wrongCount + ' 次' : '') + ' · 点击或按空格重来',
            'yellow'
        );
        RL.sound.play('win');
    }

    RL.onActivate(function () {
        if (cooling) return;
        if (playing) return;
        startGame();
    });

    renderCurrent();
    renderBest();
})();
