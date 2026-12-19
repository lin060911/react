/* ============================================================
   calcul.js — 运算反应测试 V2（算题 + 反应双线程）
   V2：修复答题间隙可重复提交 / 出题无循环直出两位数 /
       反应漏拍 3 秒兜底 / 帧级反应起点 + 事件时间戳 /
       答题圆点轨迹 / 空成绩保护 / 音效反馈
   ============================================================ */
(function () {
    'use strict';

    var circle    = RL.$('reactionCircle');
    var eqEl      = RL.$('equation');
    var indicator = RL.$('reactionIndicator');
    var scoreEl   = RL.$('scoreDisplay');
    var feedback  = RL.$('inputFeedback');
    var flowTip   = RL.Tip(RL.$('flowTip'));
    var progress  = RL.$('progress');
    var detailEl  = RL.$('calcDetail');

    var currentCalcEl  = RL.$('currentCalcScore');
    var currentReactEl = RL.$('currentReactAvg');
    var bestCalcEl     = RL.$('bestCalcScore');
    var bestReactEl    = RL.$('bestReactAvg');

    var calcSw  = RL.Stopwatch(RL.$('calcTimer'), '计算 ');
    var reactSw = RL.Stopwatch(RL.$('reactTimer'), '反应 ');

    var TOTAL_REACTIONS = 5;
    var MIN_REACT_DELAY = 2000;
    var MAX_REACT_DELAY = 5000;
    var MIN_CALC_QUESTIONS = 5;
    var NEXT_QUESTION_DELAY = 260;
    var REACT_TIMEOUT = 3000;

    var playing = false;
    var reactPhase = false;
    var questionActive = false;
    var reactCount = 0;
    var reactMiss = 0;
    var nextReactTimer = null;
    var questionTimer = null;
    var missTimer = null;
    var fbTimer = null;
    var questionRaf = 0;
    var reactRaf = 0;

    var calcTimes = [];
    var calcMarks = [];
    var reactTimes = [];
    var calcCorrect = 0;
    var calcTotal = 0;
    var currentDigit = 0;

    var best = {
        score: Number(RL.store.get('calcul.score', 'dualCalcScore') || 0),
        speed: RL.store.get('calcul.speed', 'dualCalcSpeed'),
        acc: RL.store.get('calcul.accuracy', 'dualCalcAcc'),
        count: RL.store.get('calcul.count', 'dualCalcCount') || '--',
        reactAvg: RL.store.get('calcul.reactAvg', 'dualReactAvg')
    };

    /* ---------- 出题：直接保证结果为两位数（无需 while 重摇） ---------- */
    function generateEquation() {
        var op, a, b, result;
        if (Math.random() < 0.5) {
            op = '+';
            a = RL.randInt(10, 89);
            b = RL.randInt(10, 99 - a);     // 保证 a + b ≤ 99
            result = a + b;
        } else {
            op = '×';
            a = RL.randInt(3, 9);
            b = RL.randInt(4, 9);           // 12 ~ 81，恒为两位数
            result = a * b;
        }
        var s = String(result);
        currentDigit = Number(s[s.length - 1]);
        return {
            text: a + ' ' + op + ' ' + b + ' = ' + s[0] + '<span class="eq-box">□</span>',
            digit: currentDigit
        };
    }

    /* ---------- 渲染 ---------- */
    function calcScore() {
        if (calcTimes.length < MIN_CALC_QUESTIONS || calcTotal <= 0) return 0;
        var a = RL.avg(calcTimes);
        if (!a) return 0;
        return Math.round((calcCorrect / calcTotal) * calcTimes.length * 1000000 / a);
    }

    function renderScore() {
        scoreEl.textContent = '当前计算分数：' + calcScore();
        renderCurrent();
    }

    function renderCurrent() {
        var avgTime = RL.avg(calcTimes);
        var acc = calcTotal ? (calcCorrect / calcTotal) * 100 : null;
        currentCalcEl.textContent =
            (avgTime === null ? '--' : Math.round(avgTime) + 'ms') + ' / ' +
            (acc === null ? '--' : Math.round(acc) + '%') + ' / ' + calcTotal;
        currentReactEl.textContent = RL.fmtMs(RL.avg(reactTimes));
    }

    function renderBest() {
        bestCalcEl.textContent =
            (best.speed === null || best.speed === undefined || best.speed === '' ? '--' : Math.round(best.speed) + 'ms') + ' / ' +
            (best.acc === null || best.acc === undefined || best.acc === '' ? '--' : Math.round(best.acc) + '%') + ' / ' + (best.count || '--');
        bestReactEl.textContent = RL.fmtMs(best.reactAvg);
    }

    function renderProgress() {
        var attempts = reactCount + reactMiss;
        progress.textContent = '计算 ' + calcTotal + ' 题 · 正确 ' + calcCorrect +
            ' · 反应 ' + attempts + ' / ' + TOTAL_REACTIONS +
            (reactMiss ? ' · 漏 ' + reactMiss + ' 次' : '');
    }

    function flash(text, tone) {
        /* 反馈文字瞬时显示、定时清空，不使用缩放 / 淡出动画 */
        feedback.textContent = text;
        feedback.className = 'feedback text-' + tone;
        clearTimeout(fbTimer);
        fbTimer = setTimeout(function () { feedback.textContent = ''; }, 800);
    }

    /* ---------- 流程 ---------- */
    function clearTimers() {
        clearTimeout(nextReactTimer);
        clearTimeout(questionTimer);
        clearTimeout(missTimer);
        clearTimeout(fbTimer);
        cancelAnimationFrame(questionRaf);
        cancelAnimationFrame(reactRaf);
        nextReactTimer = questionTimer = missTimer = null;
        questionRaf = reactRaf = 0;
    }

    function showQuestion() {
        questionTimer = null;
        if (!playing) return;
        /* 在下一帧内出题，并以该帧时间戳作为计算题计时起点（与刺激同帧呈现） */
        cancelAnimationFrame(questionRaf);
        questionRaf = RL.onFrame(function (ts) {
            questionRaf = 0;
            if (!playing) return;
            var q = generateEquation();
            eqEl.innerHTML = q.text;
            calcTotal++;
            questionActive = true;
            calcSw.start(ts);
            renderProgress();
        });
    }

    function startReactPhase() {
        nextReactTimer = null;
        if (!playing || reactPhase || (reactCount + reactMiss) >= TOTAL_REACTIONS) return;
        /* 在下一帧变绿，并以帧时间戳作为反应起点 */
        cancelAnimationFrame(reactRaf);
        reactRaf = RL.onFrame(function (ts) {
            reactRaf = 0;
            if (!playing || reactPhase) return;
            reactPhase = true;
            circle.classList.add('go');
            indicator.textContent = '立即点击！';
            reactSw.start(ts);
            clearTimeout(missTimer);
            missTimer = setTimeout(missReaction, REACT_TIMEOUT);
        });
    }

    function scheduleNextReact() {
        if (!playing || (reactCount + reactMiss) >= TOTAL_REACTIONS) return;
        clearTimeout(nextReactTimer);
        nextReactTimer = setTimeout(startReactPhase, RL.rand(MIN_REACT_DELAY, MAX_REACT_DELAY));
    }

    function missReaction() {
        missTimer = null;
        if (!playing || !reactPhase) return;
        reactPhase = false;
        reactSw.reset();
        circle.classList.remove('go');
        reactMiss++;
        indicator.textContent = '漏掉一次反应…';
        flowTip('反应超时，本次记为漏反应', 'orange');
        RL.sound.play('fail');
        renderProgress();
        if (reactCount + reactMiss >= TOTAL_REACTIONS) { endGame(); return; }
        scheduleNextReact();
    }

    function startGame() {
        clearTimers();
        calcSw.reset();
        reactSw.reset();
        playing = true;
        reactPhase = false;
        questionActive = false;
        reactCount = 0;
        reactMiss = 0;
        calcTimes = [];
        calcMarks = [];
        reactTimes = [];
        calcCorrect = 0;
        calcTotal = 0;
        circle.classList.remove('go');
        eqEl.textContent = '准备开始…';
        indicator.textContent = '注意圆形变绿！';
        feedback.textContent = '';
        detailEl.innerHTML = '';
        flowTip('测试开始！一边算题一边盯着圆形', 'blue');
        RL.sound.play('start');
        renderScore();
        renderProgress();
        questionTimer = setTimeout(function () {
            showQuestion();
            scheduleNextReact();
        }, 900);
    }

    function endGame() {
        /* 若结束瞬间还有一道刚出现、尚未作答的题，不计入总题数 */
        if (questionActive && calcTotal > 0) { calcTotal--; questionActive = false; }
        playing = false;
        reactPhase = false;
        clearTimers();
        calcSw.reset();
        reactSw.reset();
        circle.classList.remove('go');
        eqEl.textContent = '测试完成';
        indicator.textContent = '点击重新开始';

        renderCurrent();
        renderProgress();

        var score = calcScore();
        var avgTime = RL.avg(calcTimes);
        var acc = calcTotal ? (calcCorrect / calcTotal) * 100 : null;

        if (score > Number(best.score || 0)) {
            best.score = score;
            best.speed = avgTime;
            best.acc = acc;
            best.count = calcTotal;
            RL.store.set('calcul.score', score);
            if (avgTime !== null) RL.store.set('calcul.speed', Math.round(avgTime));
            if (acc !== null) RL.store.set('calcul.accuracy', Math.round(acc));
            RL.store.set('calcul.count', calcTotal);
        }
        var ra = RL.avg(reactTimes);
        if (ra !== null) {
            best.reactAvg = RL.betterLower(best.reactAvg, ra);
            RL.store.set('calcul.reactAvg', Math.round(best.reactAvg));
        }
        renderBest();

        var extra = reactMiss ? ' · 漏反应 ' + reactMiss + ' 次' : '';
        flowTip('测试完成！计算得分 ' + score + ' · 平均反应 ' + RL.fmtMs(ra) + extra + ' · 点击或按空格重来', 'yellow');
        RL.sound.play('win');
    }

    /* ---------- 作答 ---------- */
    function submitDigit(digit, e) {
        if (!playing || !questionActive) return;
        questionActive = false;
        var cost = calcSw.stop(e ? RL.eventTime(e) : undefined);
        calcTimes.push(cost);
        if (Number(digit) === currentDigit) {
            calcCorrect++;
            calcMarks.push('ok');
            flash('✓ 正确', 'green');
            RL.sound.play('ok');
        } else {
            calcMarks.push('bad');
            flash('✗ 错误', 'red');
            RL.sound.play('fail');
        }
        RL.dots(detailEl, calcMarks);
        renderScore();
        clearTimeout(questionTimer);
        questionTimer = setTimeout(showQuestion, NEXT_QUESTION_DELAY);
    }

    function submitReaction(e) {
        if (!playing || !reactPhase) return;
        var cost = reactSw.stop(RL.eventTime(e));
        clearTimeout(missTimer);
        reactTimes.push(cost);
        reactCount++;
        reactPhase = false;
        circle.classList.remove('go');
        indicator.textContent = '继续计算…';
        flowTip('第 ' + reactCount + ' 次反应：' + cost + ' ms', 'green');
        RL.sound.play('ok');
        renderScore();
        renderProgress();
        if (reactCount + reactMiss >= TOTAL_REACTIONS) { endGame(); return; }
        scheduleNextReact();
    }

    /* ---------- 交互 ---------- */
    RL.onActivate(function (e) {
        if (!playing) { startGame(); return; }
        if (reactPhase) submitReaction(e);
    });

    document.addEventListener('keydown', function (e) {
        if (e.repeat) return;
        var code = e.code || '';
        var digit = null;
        if (code.indexOf('Digit') === 0) digit = code.slice(5);
        else if (code.indexOf('Numpad') === 0) {
            digit = code.slice(6);
            if (!/^[0-9]$/.test(digit)) digit = null;
        }
        if (digit === null || !playing) return;
        e.preventDefault();
        submitDigit(digit, e);
    });

    RL.$$('.key').forEach(function (key) {
        key.addEventListener('pointerdown', function (e) {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            submitDigit(this.dataset.key, e);
        });
    });

    renderCurrent();
    renderBest();
    renderScore();
})();
