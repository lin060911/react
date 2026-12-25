/* ============================================================
   balls.js — 定位反应测试 V2（在多个符号中点击内芯实心的唯一目标）
   V2：渐进数量 / pointerdown + 事件时间戳 / 帧级起点 / 评级 /
       逐组柱状明细 / 误点统计 / 大舞台 / 内外双圈符号（实心内点 vs 空心内环）
   ============================================================ */
(function () {
    'use strict';

    var box      = RL.$('gameContainer');
    var timerEl  = RL.$('timer');
    var flowTip  = RL.Tip(RL.$('flowTip'));
    var progress = RL.$('progress');
    var barsEl   = RL.$('timeBars');
    var gradeEl  = RL.$('gradeBadge');

    var currentAvgEl     = RL.$('currentAvg');
    var currentFastestEl = RL.$('currentFastest');
    var currentCountEl   = RL.$('currentCount');
    var bestAvgEl        = RL.$('bestAvg');

    var TOTAL_ROUNDS = 15;
    var COOLDOWN = 420;
    var GRADE_CUTS = [400, 520, 680, 850]; // S / A / B / C（平均点击用时）

    var sw = RL.Stopwatch(timerEl);

    var playing = false;
    var cooling = false;
    var ended = false;
    var round = 0;
    var wrongClicks = 0;
    var times = [];
    var pending = null;
    var rafId = 0;

    var bestAvg = RL.store.get('balls.avg', 'reactionBestAvg');

    /* ---------- 渲染 ---------- */
    function renderCurrent() {
        currentAvgEl.textContent = RL.fmtMs(RL.avg(times));
        currentFastestEl.textContent = RL.fmtMs(RL.min(times));
        currentCountEl.textContent = round + ' / ' + TOTAL_ROUNDS;
        RL.bars(barsEl, times);
    }

    function renderBest() { bestAvgEl.textContent = RL.fmtMs(bestAvg); }

    function symbolSize() {
        var w = box.clientWidth;
        if (w < 380) return 44;
        if (w < 620) return 60;
        if (w < 1000) return 84;
        return 94;
    }

    /* 渐进难度：前 5 组 3-4 个，中 5 组 3-5 个，后 5 组 4-5 个 */
    function symbolsForRound() {
        if (round < 5) return RL.randInt(3, 4);
        if (round < 10) return RL.randInt(3, 5);
        return RL.randInt(4, 5);
    }

    /* ---------- 一轮 ---------- */
    function clearStage() {
        var nodes = box.querySelectorAll('.symbol');
        for (var i = 0; i < nodes.length; i++) nodes[i].remove();
    }

    function showRound() {
        if (!playing || ended) return;
        /* 在下一帧内一次性完成：清场 → 放置符号 → 放开点击 → 以该帧时间戳起表。
           保证符号出现与计时起点严格同帧，且此前不会提前可见。 */
        cancelAnimationFrame(rafId);
        rafId = RL.onFrame(function (ts) {
            if (!playing || ended) return;
            clearStage();

            var size = symbolSize();
            var count = symbolsForRound();
            var correctIndex = RL.randInt(0, count - 1);
            var pts = RL.scatter(box, count, size);

            progress.textContent = '第 ' + (round + 1) + ' / ' + TOTAL_ROUNDS + ' 组 · 符号 ' + count + ' 个';

            for (var i = 0; i < count; i++) {
                var isCorrect = (i === correctIndex);
                var node = document.createElement('div');
                node.className = 'symbol';
                node.dataset.correct = isCorrect ? 'true' : 'false';
                node.style.width = size + 'px';
                node.style.height = size + 'px';
                node.style.left = pts[i].x + 'px';
                node.style.top = pts[i].y + 'px';
                /* 正确 = 实心内点，干扰 = 空心内环；外圈完全一致，仅内芯填充不同 */
                var core = document.createElement('i');
                core.className = 'symbol-core';
                node.appendChild(core);
                node.addEventListener('pointerdown', onSymbolClick);
                box.appendChild(node);
            }

            cooling = false;
            sw.start(ts);
        });
    }

    function onSymbolClick(e) {
        e.stopPropagation();
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (!playing || cooling || ended) return;
        cooling = true;

        var cost = sw.stop(RL.eventTime(e));
        var isCorrect = this.dataset.correct === 'true';

        var nodes = box.querySelectorAll('.symbol');
        for (var i = 0; i < nodes.length; i++) {
            nodes[i].classList.add(nodes[i].dataset.correct === 'true' ? 'correct' : 'wrong');
        }

        if (isCorrect) {
            times.push(cost);
            round++;
            renderCurrent();
            flowTip('正确！用时 ' + cost + ' ms', 'green');
            RL.sound.play('ok');
            if (round >= TOTAL_ROUNDS) {
                pending = setTimeout(finish, COOLDOWN);
                return;
            }
            pending = setTimeout(showRound, COOLDOWN);
        } else {
            wrongClicks++;
            flowTip('点错了，本组重来（已点错 ' + wrongClicks + ' 次）', 'red');
            RL.sound.play('fail');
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
        wrongClicks = 0;
        times = [];
        renderCurrent();
        RL.renderGrade(gradeEl, null);
        clearStage();
        flowTip('测试开始！寻找内芯为实心圆点的目标', 'yellow');
        progress.textContent = '';
        pending = setTimeout(showRound, 420);
    }

    function finish() {
        playing = false;
        ended = true;
        cooling = false;
        clearStage();
        sw.reset();

        var st = RL.stats(times);
        bestAvg = RL.betterLower(bestAvg, st.avg);
        RL.store.set('balls.avg', Math.round(bestAvg));
        renderBest();
        RL.renderGrade(gradeEl, RL.grade(st.avg, GRADE_CUTS));

        progress.textContent = '测试完成 · 共 ' + TOTAL_ROUNDS + ' 组' + (wrongClicks ? ' · 点错 ' + wrongClicks + ' 次' : '');
        flowTip(
            '测试结束！平均 ' + Math.round(st.avg) + ' ms · 最快 ' + Math.round(st.min) + ' ms' +
            (wrongClicks ? ' · 点错 ' + wrongClicks + ' 次' : '') + ' · 点击或按空格重来',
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
