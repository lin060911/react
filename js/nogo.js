/* ============================================================
   nogo.js — Go / No-Go 抑制反应测试 V2
   绿色 GO 立即点击 / 红色 NO-GO 必须忍住
   V2：均衡随机序列（3-4 次 No-Go、无三连） / 帧级刺激起点 /
       试次圆点轨迹 / 抢跑计数 / 复合评级 / 结果保留
   ============================================================ */
(function () {
    'use strict';

    var circle   = RL.$('circle');
    var flowTip  = RL.Tip(RL.$('flowTip'));
    var progress = RL.$('progress');
    var dotsEl   = RL.$('trialDots');
    var gradeEl  = RL.$('gradeBadge');

    var goRateEl    = RL.$('goRate');
    var noGoRateEl  = RL.$('noGoRate');
    var avgRTEl     = RL.$('avgRT');
    var bestNoGoEl  = RL.$('bestNoGoRate');
    var bestAvgRTEl = RL.$('bestAvgRT');

    var TOTAL_TRIALS = 10;
    var NOGO_MIN = 3;
    var NOGO_MAX = 4;
    var MIN_STIMULUS = 800;
    var MAX_STIMULUS = 1000;
    var MIN_INTERVAL = 700;
    var MAX_INTERVAL = 1500;
    var FEEDBACK_DELAY = 650;
    var RESET_DELAY = 2000;
    var GRADE_CUTS = [180, 210, 250, 310]; // S / A / B / C（平均 Go 反应）

    var STATE = { IDLE: 'idle', INTERVAL: 'interval', STIMULUS: 'stimulus', RESULT: 'result' };

    var state = STATE.IDLE;
    var plan = [];            // true = NO-GO
    var trial = 0;            // 已开始的有效试次（1-based 计数后）
    var marks = [];
    var stimulusStart = 0;
    var isGo = false;
    var handled = false;
    var timer = null;
    var rafId = 0;

    var goCount = 0, goCorrect = 0;
    var noGoCount = 0, noGoCorrect = 0;
    var goTimes = [];
    var earlyCount = 0;

    /* ---------- 最佳成绩 ---------- */
    var best = (function () {
        var raw = RL.store.get('nogo.best', 'gngBestScores');
        var d = { noGoRate: null, avgRT: null };
        if (raw) {
            try {
                var p = JSON.parse(raw);
                d.noGoRate = (p.noGoRate === null || p.noGoRate === undefined) ? null : p.noGoRate;
                d.avgRT = (p.avgRT && isFinite(p.avgRT)) ? Number(p.avgRT) : null;
            } catch (e) { /* ignore */ }
        }
        return d;
    })();

    function renderBest() {
        bestNoGoEl.textContent = RL.fmtPct(best.noGoRate);
        bestAvgRTEl.textContent = RL.fmtMs(best.avgRT);
    }

    function saveBest() {
        RL.store.set('nogo.best', JSON.stringify(best));
    }

    /* ---------- 随机序列：保证 Go / No-Go 比例合理且不出现三连 ---------- */
    function hasTriple(arr) {
        for (var i = 2; i < arr.length; i++) {
            if (arr[i] === arr[i - 1] && arr[i] === arr[i - 2]) return true;
        }
        return false;
    }

    function buildPlan(total) {
        var noGoTotal = RL.randInt(NOGO_MIN, NOGO_MAX);
        var arr, guard = 0;
        do {
            arr = [];
            for (var i = 0; i < total; i++) arr.push(i < noGoTotal);
            RL.shuffle(arr);
            guard++;
        } while (hasTriple(arr) && guard < 500);

        if (hasTriple(arr)) {
            /* 兜底：G N G G N G … 交错排布，绝不会三连 */
            arr = [];
            for (var j = 0; j < total; j++) arr.push(j % 3 === 1);
        }
        return arr;
    }

    /* ---------- 渲染 ---------- */
    function renderCircle(text, cls, sub) {
        circle.className = 'stimulus-circle ' + cls;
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

    function resetStatsPanel() {
        goRateEl.textContent = '-- %';
        noGoRateEl.textContent = '-- %';
        avgRTEl.textContent = '-- ms';
        RL.renderGrade(gradeEl, null);
    }

    function resetIdleUI() {
        renderCircle('开始', 'circle-wait', '点击或按空格重新开始');
        flowTip('点击圆形或按空格键开始测试', 'gray');
        progress.textContent = '';
    }

    /* ---------- 流程 ---------- */
    function clearTimer() {
        clearTimeout(timer);
        cancelAnimationFrame(rafId);
        timer = null;
    }

    function showInterval(msg, tone) {
        if (trial >= TOTAL_TRIALS) { endTest(); return; }
        state = STATE.INTERVAL;
        handled = false;
        renderCircle('准备', 'circle-interval', '第 ' + (trial + 1) + ' / ' + TOTAL_TRIALS + ' 次');
        flowTip(msg || '准备…等待信号出现', msg ? tone : 'gray');
        clearTimer();
        timer = setTimeout(startTrial, RL.randInt(MIN_INTERVAL, MAX_INTERVAL));
    }

    function startTrial() {
        timer = null;
        if (state !== STATE.INTERVAL) return;
        /* 在下一帧呈现刺激，帧时间戳作为反应起点 */
        rafId = RL.onFrame(function (ts) {
            if (state !== STATE.INTERVAL) return;
            trial++;
            isGo = !plan[trial - 1];
            handled = false;
            stimulusStart = ts;
            progress.textContent = '第 ' + trial + ' / ' + TOTAL_TRIALS + ' 次' + (earlyCount ? ' · 抢跑 ' + earlyCount + ' 次' : '');

            if (isGo) {
                goCount++;
                renderCircle('GO！', 'circle-go', '立即点击');
                flowTip('绿色：立即点击', 'green');
            } else {
                noGoCount++;
                renderCircle('NO-GO', 'circle-nogo', '不要点击');
                flowTip('红色：不要点击', 'red');
            }

            state = STATE.STIMULUS;
            clearTimeout(timer);
            timer = setTimeout(timeoutStimulus, RL.randInt(MIN_STIMULUS, MAX_STIMULUS));
        });
    }

    function afterTrial(msg, tone) {
        state = STATE.RESULT;
        clearTimer();
        timer = setTimeout(function () { showInterval(msg, tone); }, FEEDBACK_DELAY);
    }

    function timeoutStimulus() {
        if (state !== STATE.STIMULUS || handled) return;
        handled = true;
        if (!isGo) {
            /* 红灯忍住 = 成功抑制 */
            noGoCorrect++;
            marks[trial - 1] = 'hold';
            RL.dots(dotsEl, marks);
            RL.sound.play('ok');
            afterTrial('✓ 成功抑制 · 准备下一次', 'green');
        } else {
            marks[trial - 1] = 'miss';
            RL.dots(dotsEl, marks);
            RL.sound.play('fail');
            afterTrial('✗ 错过 GO 信号 · 准备下一次', 'orange');
        }
    }

    function startTest() {
        clearTimer();
        plan = buildPlan(TOTAL_TRIALS);
        trial = 0;
        marks = [];
        for (var i = 0; i < TOTAL_TRIALS; i++) marks.push(null);
        goCount = goCorrect = noGoCount = noGoCorrect = 0;
        goTimes = [];
        earlyCount = 0;
        handled = false;
        state = STATE.INTERVAL;

        resetStatsPanel();
        RL.dots(dotsEl, marks);
        flowTip('测试开始！绿色点击，红色忍住', 'yellow');
        renderCircle('准备', 'circle-interval', '第 1 / ' + TOTAL_TRIALS + ' 次');
        clearTimer();
        timer = setTimeout(startTrial, RL.randInt(900, 1300));
    }

    function endTest() {
        clearTimer();
        state = STATE.IDLE;

        var goRate = goCount ? (goCorrect / goCount) * 100 : 0;
        var noGoRate = noGoCount ? (noGoCorrect / noGoCount) * 100 : 0;
        var avgRT = RL.avg(goTimes);

        goRateEl.textContent = RL.fmtPct(goRate);
        noGoRateEl.textContent = RL.fmtPct(noGoRate);
        avgRTEl.textContent = RL.fmtMs(avgRT);

        best.noGoRate = RL.betterHigher(best.noGoRate, noGoRate);
        if (avgRT !== null) best.avgRT = RL.betterLower(best.avgRT, avgRT);
        saveBest();
        renderBest();

        /* 复合评级：先按平均反应定档，再按正确率降档 */
        var g;
        if (avgRT === null) {
            g = RL.gradeAt(4);
        } else {
            g = RL.grade(avgRT, GRADE_CUTS);
            if (goRate < 100 || noGoRate < 100) g = RL.gradeAt(g.index + 1);
            if (noGoRate < 67 || goRate < 60) g = RL.gradeAt(g.index + 1);
        }
        RL.renderGrade(gradeEl, g);

        renderCircle('完成', 'circle-wait', 'Go ' + goCorrect + '/' + goCount + ' · No-Go ' + noGoCorrect + '/' + noGoCount);
        flowTip(
            '测试结束 · 综合评级 ' + g.grade + ' · ' + RESET_DELAY / 1000 + ' 秒后可重新开始',
            'yellow'
        );
        progress.textContent = '共 ' + TOTAL_TRIALS + ' 次' + (earlyCount ? ' · 抢跑 ' + earlyCount + ' 次' : '');
        RL.sound.play('win');

        setTimeout(function () {
            if (state === STATE.IDLE) resetIdleUI();
        }, RESET_DELAY);
    }

    /* ---------- 交互 ---------- */
    RL.onActivate(function (e) {
        if (state === STATE.IDLE) { startTest(); return; }

        if (state === STATE.INTERVAL) {
            earlyCount++;
            flowTip('还没出现信号，抢跑 +1，请等待', 'orange');
            RL.sound.play('early');
            return;
        }

        if (state === STATE.STIMULUS && !handled) {
            handled = true;
            clearTimeout(timer);

            if (isGo) {
                var rt = Math.max(0, Math.round(RL.eventTime(e) - stimulusStart));
                goTimes.push(rt);
                goCorrect++;
                marks[trial - 1] = 'ok';
                RL.dots(dotsEl, marks);
                renderCircle(rt + ' ms', 'circle-go', 'GO');
                flowTip('反应时间：' + rt + ' ms', 'green');
                RL.sound.play('ok');
            } else {
                marks[trial - 1] = 'bad';
                RL.dots(dotsEl, marks);
                renderCircle('错误！', 'circle-nogo', '红色不应点击');
                flowTip('红色不应点击，本次失败', 'red');
                RL.sound.play('fail');
            }
            afterTrial();
        }
    });

    renderBest();
    resetStatsPanel();
    resetIdleUI();
    RL.dots(dotsEl, []);
})();
