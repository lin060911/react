/* ============================================================
   recognize.js — 辨别反应测试 V2（按颜色 + 形状锁定目标图形）
   V2：目标属性袋抽均衡 / 干扰项去重 + 固定混入「同形异色 / 同色异形」
       易混项 / 渐进数量 / 渐进难度 / 谜底错选时高亮正确项 /
       准确率与用时轨迹 / 复合评级 / 修复空成绩写入
   ============================================================ */
(function () {
    'use strict';

    var box      = RL.$('gameContainer');
    var timerEl  = RL.$('timer');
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
        { name: '圆形', cls: 'shape-circle' },
        { name: '正方形', cls: 'shape-square' },
        { name: '三角形', cls: 'shape-triangle' },
        { name: '菱形', cls: 'shape-diamond' },
        { name: '圆环', cls: 'shape-ring' },
        { name: '五边形', cls: 'shape-pentagon' },
        { name: '六边形', cls: 'shape-hexagon' },
        { name: '四角星', cls: 'shape-four-star' },
        { name: '五角星', cls: 'shape-five-star' }
    ];
    var COLORS = [
        { name: '红色', value: '#fd4b4b' },
        { name: '橙色', value: '#ff8f49' },
        { name: '黄色', value: '#f4ff57' },
        { name: '绿色', value: '#3eff48' },
        { name: '蓝色', value: '#3f88fd' },
        { name: '白色', value: '#f0f0f0' }
    ];

    var TOTAL_ROUNDS = 15;
    var COOLDOWN = 420;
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

    function buildShape(shape, color, isCorrect) {
        var node = document.createElement('div');
        node.className = 'shape ' + shape.cls;
        node.dataset.correct = isCorrect ? 'true' : 'false';

        var size = shapeSize();
        if (shape.cls === 'shape-triangle') {
            node.style.borderLeftWidth = (size / 2) + 'px';
            node.style.borderRightWidth = (size / 2) + 'px';
            node.style.borderBottomWidth = (size * 0.87) + 'px';
            node.style.borderBottomColor = color.value;
        } else if (shape.cls === 'shape-ring') {
            node.style.width = size + 'px';
            node.style.height = size + 'px';
            node.style.borderWidth = Math.max(6, Math.round(size * 0.16)) + 'px';
            node.style.borderColor = color.value;
        } else {
            node.style.width = size + 'px';
            node.style.height = size + 'px';
            node.style.backgroundColor = color.value;
        }
        return node;
    }

    function showRound() {
        if (!playing || ended) return;
        /* 在下一帧内一次性完成：清场 → 选目标 → 放置图形 → 放开点击 → 以该帧时间戳起表 */
        cancelAnimationFrame(rafId);
        rafId = RL.onFrame(function (ts) {
            if (!playing || ended) return;
            clearStage();

            var count = shapesForRound();
            var t = pickTarget();
            var items = buildItems(t.color, t.shape, count);
            var size = shapeSize();
            var pts = RL.scatter(box, count, size);

            flowTip('选择 [ ' + t.color.name + ' ] 的 [ ' + t.shape.name + ' ]', 'imp');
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
            pending = setTimeout(showRound, COOLDOWN);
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
        clearStage();
        renderCurrent();
        RL.dots(dotsEl, []);
        RL.renderGrade(gradeEl, null);
        progress.textContent = '';
        flowTip('测试开始！寻找目标图形', 'yellow');
        RL.sound.play('start');
        pending = setTimeout(showRound, 420);
    }

    function finish() {
        playing = false;
        ended = true;
        cooling = false;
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
