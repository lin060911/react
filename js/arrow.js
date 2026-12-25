/* ============================================================
   arrow.js — 箭头反应测试 V2（方向键 / WASD / 滑动）
   V2：同方向不三连 / 间隔随连击自适应收紧 / 帧级起点 +
       事件时间戳 / 评级 / 连击圆点轨迹 / 方向错与超时区分 /
       前 10 次带绿色边框提示，第 11 次起提示消失，共 50 次
   ============================================================ */
(function () {
    'use strict';

    var arrowEl  = RL.$('arrow');
    var timerEl  = RL.$('timer');
    var flowTip  = RL.Tip(RL.$('flowTip'));
    var progress = RL.$('progress');
    var dotsEl   = RL.$('hitDots');
    var gradeEl  = RL.$('gradeBadge');

    var currentFastestEl = RL.$('currentFastest');
    var currentAvgEl     = RL.$('currentAvg');
    var currentCorrectEl = RL.$('currentCorrect');
    var bestFastestEl    = RL.$('bestFastest');
    var bestAvgEl        = RL.$('bestAvg');
    var bestCorrectEl    = RL.$('bestCorrect');

    var DIRECTIONS = ['up', 'down', 'left', 'right'];
    var SYMBOLS = { up: '▲', down: '▼', left: '◀', right: '▶' };
    var KEY_MAP = {
        ArrowUp: 'up', KeyW: 'up',
        ArrowDown: 'down', KeyS: 'down',
        ArrowLeft: 'left', KeyA: 'left',
        ArrowRight: 'right', KeyD: 'right'
    };

    var TIMEOUT = 600;
    var START_DELAY = 500;
    var SWIPE_THRESHOLD = 24;
    var MAX_SAME_RUN = 2;        // 同一方向最多连续出现 2 次
    var CUE_ROUNDS = 10;         // 前 10 次箭头带绿色边框提示
    var TOTAL_ROUNDS = 50;       // 完成 50 次结束
    var HIT_CUTS = [30, 22, 15, 8]; // 连击数 S / A / B / C

    var sw = RL.Stopwatch(timerEl);

    var playing = false;
    var cooling = false;
    var ended = false;
    var direction = '';
    var times = [];
    var marks = [];
    var lastDirs = [];
    var nextTimer = null;
    var timeoutTimer = null;
    var rafId = 0;
    var touchOrigin = null;

    var best = {
        fastest: RL.store.get('arrow.fastest', 'bestFastest'),
        avg: RL.store.get('arrow.avg', 'bestAvg'),
        correct: RL.store.get('arrow.correct', 'bestCorrect') || 0
    };

    /* ---------- 渲染 ---------- */
    function renderArrow(dir) {
        if (!dir) { arrowEl.className = 'arrow hidden'; arrowEl.textContent = ''; return; }
        /* 状态瞬时切换：箭头不做淡入 / 缩放过渡；第 11 次起去掉绿色边框提示 */
        var cueOff = times.length >= CUE_ROUNDS;
        arrowEl.className = 'arrow ' + dir + (cueOff ? ' cue-off' : '');
        arrowEl.textContent = SYMBOLS[dir];
    }

    function renderProgress() {
        progress.textContent = '连击 ' + times.length + ' / ' + TOTAL_ROUNDS +
            (times.length >= CUE_ROUNDS ? ' · 无绿边提示' : '');
    }

    function renderCurrent() {
        currentFastestEl.textContent = RL.fmtMs(RL.min(times));
        currentAvgEl.textContent = RL.fmtMs(RL.avg(times));
        currentCorrectEl.textContent = String(times.length);
        RL.dots(dotsEl, marks);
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
        RL.store.set('arrow.fastest', Math.round(best.fastest));
        RL.store.set('arrow.avg', Math.round(best.avg));
        RL.store.set('arrow.correct', best.correct);
        renderBest();
    }

    /* ---------- 方向与节奏 ---------- */
    function pickDirection() {
        var dir = RL.pick(DIRECTIONS);
        var n = lastDirs.length;
        if (n >= MAX_SAME_RUN && lastDirs[n - 1] === dir && lastDirs[n - 2] === dir) {
            var others = DIRECTIONS.filter(function (d) { return d !== dir; });
            dir = RL.pick(others);
        }
        lastDirs.push(dir);
        if (lastDirs.length > MAX_SAME_RUN) lastDirs.shift();
        return dir;
    }

    /* 随连击数提高，出现间隔整体收紧（下限保护，避免不可完成） */
    function scheduleNext() {
        cooling = true;
        var n = times.length;
        var lo = Math.max(150, 230 - n * 2);
        var hi = Math.max(lo + 110, 600 - n * 11);
        clearTimeout(nextTimer);
        nextTimer = setTimeout(function () {
            nextTimer = null;
            showArrow();
        }, RL.rand(lo, hi));
    }

    /* ---------- 流程 ---------- */
    function clearTimers() {
        clearTimeout(nextTimer);
        clearTimeout(timeoutTimer);
        cancelAnimationFrame(rafId);
        nextTimer = timeoutTimer = null;
    }

    function showArrow() {
        if (ended || !playing) return;
        /* 在下一帧内一次性完成：定方向 → 显示箭头 → 放开输入 → 以该帧时间戳起表 */
        cancelAnimationFrame(rafId);
        rafId = RL.onFrame(function (ts) {
            if (ended || !playing) return;
            direction = pickDirection();
            renderArrow(direction);
            flowTip('按对应方向键' + (times.length >= CUE_ROUNDS ? '（无提示）' : ''), 'yellow');

            cooling = false;
            sw.start(ts);
            clearTimeout(timeoutTimer);
            timeoutTimer = setTimeout(function () {
                timeoutTimer = null;
                finish('超时！600 ms 内未操作', 'miss', false);
            }, TIMEOUT);
        });
    }

    function startTest() {
        clearTimers();
        renderArrow('');
        times = [];
        marks = [];
        lastDirs = [];
        direction = '';
        playing = true;
        ended = false;
        cooling = true;
        renderCurrent();
        RL.renderGrade(gradeEl, null);
        progress.textContent = '';
        flowTip('准备开始…', 'yellow');
        RL.sound.play('start');
        nextTimer = setTimeout(function () {
            nextTimer = null;
            showArrow();
        }, START_DELAY);
    }

    function finish(reason, mark, success) {
        playing = false;
        ended = true;
        cooling = false;
        direction = '';
        clearTimers();
        sw.reset();
        renderArrow('');
        if (mark) marks.push(mark);
        renderCurrent();
        saveBest();
        RL.renderGrade(gradeEl, RL.grade(times.length, HIT_CUTS, true));
        progress.textContent = '完成 ' + times.length + ' / ' + TOTAL_ROUNDS + ' 次';
        flowTip(
            reason + ' · 正确 ' + times.length + ' 次 · ' +
            (success ? '点击或按空格重来' : '按空格或点击屏幕重来'),
            success ? 'green' : 'red'
        );
        RL.sound.play(success ? 'win' : 'fail');
    }

    /* ---------- 作答 ---------- */
    function answer(input, ts) {
        if (!playing || ended || cooling || !direction) return;
        var cost = sw.stop(ts);
        clearTimeout(timeoutTimer);
        renderArrow('');
        cooling = true;

        if (input === direction) {
            times.push(cost);
            marks.push('ok');
            direction = '';
            renderCurrent();
            renderProgress();
            if (times.length >= TOTAL_ROUNDS) {
                finish('完成全部 ' + TOTAL_ROUNDS + ' 次！', null, true);
                return;
            }
            flowTip('正确！' + cost + ' ms · 连击 ' + times.length, 'green');
            RL.sound.play('ok');
            scheduleNext();
        } else {
            marks.push('bad');
            finish('方向错误！最后用时 ' + cost + ' ms', null, false);
        }
    }

    RL.onActivate(function () {
        if (playing || cooling) return;
        startTest();
    });

    document.addEventListener('keydown', function (e) {
        var dir = KEY_MAP[e.code];
        if (!dir) return;
        if (e.repeat) { e.preventDefault(); return; }
        /* 未开始时交给空格激活逻辑；方向键仅在测试中生效 */
        if (!playing) return;
        e.preventDefault();
        answer(dir, RL.eventTime(e));
    });

    /* 移动端：滑动作答 */
    document.addEventListener('touchstart', function (e) {
        var t = e.touches[0];
        if (!t) return;
        touchOrigin = { x: t.clientX, y: t.clientY };
    }, { passive: true });

    document.addEventListener('touchend', function (e) {
        if (!touchOrigin) return;
        var t = e.changedTouches[0];
        var dx = t.clientX - touchOrigin.x;
        var dy = t.clientY - touchOrigin.y;
        touchOrigin = null;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_THRESHOLD) return;   // 轻点不当作滑动
        var dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
        answer(dir, RL.eventTime(e));
    }, { passive: true });

    renderCurrent();
    renderBest();
})();
