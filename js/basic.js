/* ============================================================
   basic.js — 基础反应测试 V2（看到绿色立即点击，5 次一组）
   V2：帧级刺激起点 + 事件时间戳 / 评级 / 每轮柱状明细 / 稳定性统计
   ============================================================ */
(function () {
    'use strict';

    var circle   = RL.$('circle');
    var flowTip  = RL.Tip(RL.$('flowTip'));
    var progress = RL.$('progress');
    var barsEl   = RL.$('timeBars');
    var gradeEl  = RL.$('gradeBadge');

    var currentAvgEl     = RL.$('currentAvg');
    var currentFastestEl = RL.$('currentFastest');
    var currentCountEl   = RL.$('currentCount');
    var bestAvgEl        = RL.$('bestAvg');
    var bestFastestEl    = RL.$('bestFastest');

    var TOTAL_ROUNDS = 5;
    var MIN_DELAY = 2000;
    var MAX_DELAY = 4000;
    var RETRY_DELAY = 800;   // 提前点击后重试
    var NEXT_DELAY = 700;    // 单次完成后的间隔
    var GRADE_CUTS = [170, 200, 240, 290]; // S / A / B / C 分界（ms）

    var STATE = { IDLE: 'idle', WAITING: 'waiting', GO: 'go', RESULT: 'result', EARLY: 'early' };

    var state = STATE.IDLE;
    var round = 0;            // 已完成的有效次数
    var earlyCount = 0;       // 提前点击次数
    var times = [];
    var goStart = 0;
    var waitTimer = null;
    var stepTimer = null;
    var rafId = 0;

    var bestAvg = RL.store.get('basic.avg', 'baselineBestAvg');
    var bestFastest = RL.store.get('basic.fastest');

    /* ---------- 渲染 ---------- */
    function renderCircle(text, cls, sub) {
        circle.className = 'reaction-circle ' + cls;
        circle.innerHTML = '';
        var main = document.createElement('div');
        main.textContent = text;
        circle.appendChild(main);
        if (sub) {
            var s = document.createElement('div');
            s.className = 'sub';
            s.textContent = sub;
            circle.appendChild(s);
        }
    }

    function renderProgress() {
        progress.textContent = round > 0
            ? ('已完成 ' + round + ' / ' + TOTAL_ROUNDS + ' 次' + (earlyCount ? ' · 提前点击 ' + earlyCount + ' 次' : ''))
            : '';
    }

    function renderCurrent() {
        currentAvgEl.textContent = RL.fmtMs(RL.avg(times));
        currentFastestEl.textContent = RL.fmtMs(RL.min(times));
        currentCountEl.textContent = round + ' / ' + TOTAL_ROUNDS;
        RL.bars(barsEl, times);
    }

    function renderBest() {
        bestAvgEl.textContent = RL.fmtMs(bestAvg);
        bestFastestEl.textContent = RL.fmtMs(bestFastest);
    }

    function resetUI() {
        renderCircle('准备', 'wait', '点击或按空格开始');
        flowTip('点击圆形或按空格键开始测试', 'gray');
        renderProgress();
        renderCurrent();
        RL.renderGrade(gradeEl, null);
    }

    /* ---------- 流程 ---------- */
    function clearTimers() {
        clearTimeout(waitTimer);
        clearTimeout(stepTimer);
        cancelAnimationFrame(rafId);
        waitTimer = stepTimer = null;
    }

    function startRound() {
        clearTimers();
        state = STATE.WAITING;
        renderCircle('等待', 'wait', '第 ' + (round + 1) + ' / ' + TOTAL_ROUNDS + ' 次');
        flowTip('等待变绿，不要提前点击', 'gray');

        waitTimer = setTimeout(function () {
            waitTimer = null;
            if (state !== STATE.WAITING) return;
            /* 在下一帧内切换为绿色，并以该帧时间戳作为刺激起点 */
            rafId = RL.onFrame(function (ts) {
                if (state !== STATE.WAITING) return;
                state = STATE.GO;
                goStart = ts;
                renderCircle('点击！', 'go');
                flowTip('绿色！立即点击', 'green');
            });
        }, RL.rand(MIN_DELAY, MAX_DELAY));
    }

    function startTest() {
        clearTimers();
        times = [];
        round = 0;
        earlyCount = 0;
        renderCurrent();
        renderProgress();
        RL.renderGrade(gradeEl, null);
        startRound();
    }

    function handleEarly() {
        clearTimers();
        state = STATE.EARLY;
        earlyCount++;
        RL.sound.play('early');
        renderCircle('提前点击', 'tooearly', '本次无效');
        flowTip('提前点击！本次不计入，稍后重试', 'red');
        renderProgress();
        stepTimer = setTimeout(function () {
            if (state !== STATE.EARLY) return;
            startRound();
        }, RETRY_DELAY);
    }

    function handleHit(e) {
        clearTimers();
        /* 以事件时间戳计算反应，避免回调排队误差 */
        var rt = Math.max(0, Math.round(RL.eventTime(e) - goStart));
        times.push(rt);
        round++;
        renderCurrent();
        renderProgress();

        state = STATE.RESULT;
        renderCircle(rt + ' ms', 'go', '第 ' + round + ' / ' + TOTAL_ROUNDS + ' 次');
        flowTip('反应时间：' + rt + ' ms', 'green');
        RL.sound.play('ok');

        if (round >= TOTAL_ROUNDS) {
            stepTimer = setTimeout(finish, 900);
        } else {
            stepTimer = setTimeout(startRound, NEXT_DELAY);
        }
    }

    function finish() {
        clearTimers();
        state = STATE.IDLE;

        var st = RL.stats(times);
        bestAvg = RL.betterLower(bestAvg, st.avg);
        bestFastest = RL.betterLower(bestFastest, st.min);
        RL.store.set('basic.avg', Math.round(bestAvg));
        RL.store.set('basic.fastest', Math.round(bestFastest));
        renderBest();

        var g = RL.grade(st.avg, GRADE_CUTS);
        RL.renderGrade(gradeEl, g);
        renderCircle(Math.round(st.avg) + ' ms', 'wait', '本组平均');
        flowTip(
            '测试结束 · 平均 ' + Math.round(st.avg) + ' ms · 波动 ±' + Math.round(st.sd) +
            ' ms' + (earlyCount ? ' · 抢跑 ' + earlyCount + ' 次' : '') + ' · 点击或按空格再来一组',
            'yellow'
        );
        progress.textContent = '本组完成 · 有效 ' + round + ' 次' + (earlyCount ? ' · 提前点击 ' + earlyCount + ' 次' : '');
        RL.sound.play('win');
    }

    /* ---------- 交互 ---------- */
    RL.onActivate(function (e) {
        if (state === STATE.IDLE) { startTest(); return; }
        if (state === STATE.WAITING) { handleEarly(); return; }
        if (state === STATE.GO) { handleHit(e); return; }
    });

    renderBest();
    resetUI();
})();
