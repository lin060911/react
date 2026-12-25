/* ============================================================
   HSline.js — 头线定位测试 V2（FPS 头线快速点击）
   V2：连击缩圈（目标球随命中次数缩小） / 出现间隔自适应收窄 /
       空枪满 10 次立即结算 / 帧级起点 + 事件时间戳 / 连击评级 / 用时柱状明细
   ============================================================ */
(function () {
    'use strict';

    var ball     = RL.$('targetBall');
    var box      = RL.$('targetContainer');
    var timerEl  = RL.$('timer');
    var flowTip  = RL.Tip(RL.$('flowTip'));
    var progress = RL.$('progress');
    var barsEl   = RL.$('timeBars');
    var gradeEl  = RL.$('gradeBadge');

    var currentFastestEl = RL.$('currentFastest');
    var currentAvgEl     = RL.$('currentAvg');
    var currentCorrectEl = RL.$('currentCorrect');
    var bestFastestEl    = RL.$('bestFastest');
    var bestAvgEl        = RL.$('bestAvg');
    var bestCorrectEl    = RL.$('bestCorrect');

    var TIMEOUT = 1000;
    var COOLDOWN = 240;
    var EDGE_PAD = 18;
    var START_DELAY = 500;
    var MISS_LIMIT = 10;          // 空枪满 10 次立即结算
    var HIT_CUTS = [15, 10, 6, 3]; // 连击数 S / A / B / C

    var sw = RL.Stopwatch(timerEl);

    var playing = false;
    var cooling = false;
    var ended = false;
    var times = [];
    var misses = 0;
    var ballTimer = null;
    var timeoutTimer = null;
    var rafId = 0;

    var best = {
        fastest: RL.store.get('hs.fastest', 'mouseBestFastest'),
        avg: RL.store.get('hs.avg', 'mouseBestAvg'),
        correct: RL.store.get('hs.correct', 'mouseBestCorrect') || 0
    };

    /* ---------- 渲染 ---------- */
    function renderCurrent() {
        currentFastestEl.textContent = RL.fmtMs(RL.min(times));
        currentAvgEl.textContent = RL.fmtMs(RL.avg(times));
        currentCorrectEl.textContent = String(times.length);
        RL.bars(barsEl, times, { limit: 20 });
        progress.textContent = times.length
            ? ('已命中 ' + times.length + ' 次 · 空枪 ' + misses + ' / ' + MISS_LIMIT)
            : '';
    }

    function renderBest() {
        bestFastestEl.textContent = RL.fmtMs(best.fastest);
        bestAvgEl.textContent = RL.fmtMs(best.avg);
        bestCorrectEl.textContent = String(best.correct || 0);
    }

    function saveBest() {
        var st = RL.stats(times);
        if (!st.count) return;
        best.fastest = RL.betterLower(best.fastest, st.min);
        best.avg = RL.betterLower(best.avg, st.avg);
        best.correct = RL.betterHigher(best.correct, st.count);
        RL.store.set('hs.fastest', Math.round(best.fastest));
        RL.store.set('hs.avg', Math.round(best.avg));
        RL.store.set('hs.correct', best.correct);
        renderBest();
    }

    /* ---------- 难度曲线 ---------- */
    function ballSize() {
        /* 每命中 4 次缩小 2px，下限 22px */
        return Math.max(22, 36 - Math.floor(times.length / 4) * 2);
    }

    /* ---------- 流程 ---------- */
    function clearTimers() {
        clearTimeout(ballTimer);
        clearTimeout(timeoutTimer);
        cancelAnimationFrame(rafId);
        ballTimer = timeoutTimer = null;
    }

    function showBall() {
        ballTimer = null;
        if (ended || !playing) return;

        /* 在下一帧内一次性完成：定位 → 显示小球 → 放开点击 → 以该帧时间戳起表 */
        cancelAnimationFrame(rafId);
        rafId = RL.onFrame(function (ts) {
            if (ended || !playing) return;

            var size = ballSize();
            ball.style.width = size + 'px';
            ball.style.height = size + 'px';
            var pad = size / 2 + EDGE_PAD;
            var x = RL.rand(pad, Math.max(pad, box.clientWidth - pad));
            ball.style.left = x + 'px';
            ball.classList.remove('hidden');
            flowTip('快速点击目标小球！', 'yellow');

            cooling = false;
            sw.start(ts);
            clearTimeout(timeoutTimer);
            timeoutTimer = setTimeout(timeout, TIMEOUT);
        });
    }

    function timeout() {
        timeoutTimer = null;
        if (ended || !playing) return;
        sw.stop();
        ball.classList.add('hidden');
        endGame('超时！1000 ms 内未点击');
    }

    function startTest() {
        clearTimers();
        ball.classList.add('hidden');
        times = [];
        misses = 0;
        playing = true;
        cooling = true;
        ended = false;
        RL.renderGrade(gradeEl, null);
        renderCurrent();
        flowTip('准备开始…', 'yellow');
        RL.sound.play('start');
        ballTimer = setTimeout(showBall, START_DELAY);
    }

    function endGame(reason) {
        playing = false;
        ended = true;
        cooling = false;
        clearTimers();
        sw.reset();
        ball.classList.add('hidden');
        saveBest();
        RL.renderGrade(gradeEl, RL.grade(times.length, HIT_CUTS, true));
        renderCurrent();
        progress.textContent = '命中 ' + times.length + ' 次' + (misses ? ' · 空枪 ' + misses + ' 次' : '') +
            (times.length ? ' · 命中率 ' + Math.round(times.length / (times.length + misses) * 100) + '%' : '');
        flowTip(
            reason + ' · 命中 ' + times.length + ' 次' +
            (misses ? ' · 空枪 ' + misses + ' 次' : '') + ' · 点击或按空格重来',
            'red'
        );
        RL.sound.play('fail');
    }

    /* ---------- 交互 ---------- */
    function hit(e) {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        if (!playing || cooling || ended) return;

        var cost = sw.stop(RL.eventTime(e));
        cooling = true;
        clearTimeout(timeoutTimer);
        times.push(cost);
        ball.classList.add('hidden');
        renderCurrent();
        var streak = times.length;
        flowTip('命中！' + cost + ' ms · 连击 ' + streak + ' · 目标 ' + ballSize() + ' px', 'green');
        RL.sound.play(streak % 5 === 0 ? 'great' : 'ok');
        ballTimer = setTimeout(showBall, COOLDOWN);
    }

    /* 空枪：小球可见时点空舞台，累计满 10 次立即结算 */
    function onStageDown(e) {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (!playing || cooling || ended) return;
        if (ball.classList.contains('hidden')) return;
        /* 阻止本次按下继续冒泡触发「结束后点击重来」，空枪满额时尤其关键 */
        e.stopPropagation();
        misses++;
        renderCurrent();
        RL.sound.play('tick');
        if (misses >= MISS_LIMIT) {
            endGame('空枪满 ' + MISS_LIMIT + ' 次，测试结束');
            return;
        }
        flowTip('空枪！未命中目标（空枪 ' + misses + ' / ' + MISS_LIMIT + '）', 'orange');
    }

    ball.addEventListener('pointerdown', hit);
    box.addEventListener('pointerdown', onStageDown);

    RL.onActivate(function () {
        if (playing || cooling) return;
        startTest();
    });

    renderCurrent();
    renderBest();
})();
