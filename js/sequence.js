/* ============================================================
   sequence.js — 序列反应测试 V2
   区域内随机出现 6 个带数字 1 - 6 的圆，按 1 → 6 的顺序依次点灭。
   计时口径：每轮 6 个圆在同一动画帧内插入并以该帧时间戳起表；
   点击/熄灭以 pointerdown 的事件时间戳计算；点灭为瞬时状态切换，
   无过渡动画。错点记 1 次错点（不熄灭、不中断计时）。
   共 5 轮：成绩 = 每轮平均用时 + 点击准确率 + 综合评级。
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
    var ruleGradeEl = RL.$('gradeRule');

    var currentAvgEl      = RL.$('currentAvg');
    var currentAccuracyEl = RL.$('currentAccuracy');
    var currentCountEl    = RL.$('currentCount');
    var bestAvgEl         = RL.$('bestAvg');
    var bestAccuracyEl    = RL.$('bestAccuracy');

    var COUNT = 6;
    var TOTAL_ROUNDS = 5;
    var COOLDOWN = 420;
    var WRONG_FLASH = 240; // 错点红色提示时长（仅视觉反馈，不进测试时钟）
    var GRADE_CUTS = [3000, 3600, 4200, 5000]; // S / A / B / C（每轮平均用时）
    var ACC_CUTS = [95, 75]; // 准确率低于这两个值各降一档

    var sw = RL.Stopwatch(timerEl);

    var playing = false;
    var cooling = false;
    var ended = false;
    var round = 0;
    var nextNum = 1;
    var roundWrong = 0;
    var wrongTotal = 0;
    var goodClicks = 0;
    var times = [];
    var marks = [];
    var pending = null;
    var flashTimers = [];
    var rafId = 0;

    var best = {
        avg: RL.store.get('sequence.avg'),
        accuracy: RL.store.get('sequence.accuracy')
    };

    /* ---------- 渲染 ---------- */
    function accuracyNow() {
        var total = goodClicks + wrongTotal;
        return total > 0 ? (goodClicks / total) * 100 : null;
    }

    function renderCurrent() {
        currentAvgEl.textContent = RL.fmtMs(RL.avg(times));
        currentAccuracyEl.textContent = RL.fmtPct(accuracyNow());
        currentCountEl.textContent = round + ' / ' + TOTAL_ROUNDS;
        RL.bars(barsEl, times);
    }

    function renderBest() {
        bestAvgEl.textContent = RL.fmtMs(best.avg);
        bestAccuracyEl.textContent = RL.fmtPct(best.accuracy);
    }

    function itemSize() {
        var w = box.clientWidth;
        if (w < 380) return 54;
        if (w < 620) return 68;
        if (w < 1000) return 84;
        return 92;
    }

    /* ---------- 一轮 ---------- */
    function clearFlash() {
        for (var i = 0; i < flashTimers.length; i++) clearTimeout(flashTimers[i]);
        flashTimers = [];
    }

    function clearStage() {
        clearFlash();
        var nodes = box.querySelectorAll('.seq-item');
        for (var i = 0; i < nodes.length; i++) nodes[i].remove();
    }

    function showRound() {
        if (!playing || ended) return;
        /* 同一帧内一次性完成：清场 → 放置 6 个数字圆 → 放开点击 → 以该帧时间戳起表 */
        cancelAnimationFrame(rafId);
        rafId = RL.onFrame(function (ts) {
            if (!playing || ended) return;
            clearStage();
            nextNum = 1;
            roundWrong = 0;

            var size = itemSize();
            var nums = [];
            for (var n = 1; n <= COUNT; n++) nums.push(n);
            RL.shuffle(nums);
            var pts = RL.scatter(box, COUNT, size);

            for (var i = 0; i < COUNT; i++) {
                var node = document.createElement('div');
                node.className = 'seq-item';
                node.dataset.num = String(nums[i]);
                node.style.width = size + 'px';
                node.style.height = size + 'px';
                node.style.left = pts[i].x + 'px';
                node.style.top = pts[i].y + 'px';
                node.style.fontSize = Math.round(size * 0.44) + 'px';
                node.textContent = String(nums[i]);
                node.addEventListener('pointerdown', onItemDown);
                box.appendChild(node);
            }

            progress.textContent = '第 ' + (round + 1) + ' / ' + TOTAL_ROUNDS + ' 轮 · 下一个 ' + nextNum;
            cooling = false;
            sw.start(ts);
        });
    }

    function onItemDown(e) {
        e.stopPropagation();
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (!playing || cooling || ended) return;

        var node = this;
        if (node.classList.contains('is-out')) return;
        var num = Number(node.dataset.num);
        var ts = RL.eventTime(e);

        if (num === nextNum) {
            goodClicks++;
            node.classList.remove('is-wrong');
            node.classList.add('is-out');
            nextNum++;
            RL.sound.play('tick');

            if (nextNum > COUNT) {
                /* 6 个全部点灭：以本次点击事件时间戳结束本轮计时 */
                cooling = true;
                var cost = sw.stop(ts);
                times.push(cost);
                marks.push(roundWrong === 0 ? 'ok' : 'bad');
                round++;
                renderCurrent();
                RL.dots(dotsEl, marks);
                flowTip(
                    '本轮完成！用时 ' + cost + ' ms' +
                    (roundWrong ? ' · 本轮错点 ' + roundWrong + ' 次' : ''),
                    roundWrong ? 'yellow' : 'green'
                );
                RL.sound.play('ok');
                clearTimeout(pending);
                if (round >= TOTAL_ROUNDS) {
                    pending = setTimeout(finish, COOLDOWN);
                } else {
                    pending = setTimeout(showRound, COOLDOWN);
                }
            } else {
                progress.textContent = '第 ' + (round + 1) + ' / ' + TOTAL_ROUNDS + ' 轮 · 下一个 ' + nextNum;
                flowTip('已点灭 ' + num + '，下一个 ' + nextNum, 'green');
            }
        } else {
            roundWrong++;
            wrongTotal++;
            node.classList.add('is-wrong');
            flashTimers.push(setTimeout(function () { node.classList.remove('is-wrong'); }, WRONG_FLASH));
            flowTip('顺序错误！应该先点 ' + nextNum + '（本轮错点 ' + roundWrong + ' 次）', 'red');
            RL.sound.play('fail');
            renderCurrent();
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
        nextNum = 1;
        roundWrong = 0;
        wrongTotal = 0;
        goodClicks = 0;
        times = [];
        marks = [];
        clearStage();
        renderCurrent();
        RL.dots(dotsEl, []);
        RL.renderGrade(gradeEl, null);
        progress.textContent = '';
        flowTip('测试开始！按 1 → 6 的顺序依次点灭数字圆', 'yellow');
        RL.sound.play('start');
        pending = setTimeout(showRound, 420);
    }

    function finish() {
        clearTimeout(pending);
        playing = false;
        ended = true;
        cooling = false;
        clearStage();
        sw.reset();

        var avg = RL.avg(times);
        var acc = accuracyNow();
        if (acc === null) acc = 0;
        if (avg !== null) best.avg = RL.betterLower(best.avg, avg);
        best.accuracy = RL.betterHigher(best.accuracy, acc);
        /* 仅在有有效数值时写入，避免把空成绩存成 0 */
        if (best.avg !== null && best.avg !== undefined) RL.store.set('sequence.avg', Math.round(best.avg));
        if (best.accuracy !== null && best.accuracy !== undefined) RL.store.set('sequence.accuracy', Math.round(best.accuracy));
        renderBest();

        /* 复合评级：按每轮平均用时定档，错点过多时按准确率降档（放宽：低于 95% / 75% 才降档） */
        var g;
        if (avg === null) {
            g = RL.gradeAt(4);
        } else {
            g = RL.grade(avg, GRADE_CUTS);
            if (acc < ACC_CUTS[0]) g = RL.gradeAt(g.index + 1);
            if (acc < ACC_CUTS[1]) g = RL.gradeAt(g.index + 1);
        }
        RL.renderGrade(gradeEl, g);

        var totalClicks = goodClicks + wrongTotal;
        progress.textContent = '测试完成 · 准确率 ' + Math.round(acc) + '%（' + goodClicks + ' / ' + totalClicks + ' 次点击）';
        flowTip(
            '测试结束！每轮平均 ' + RL.fmtMs(avg) + ' · 准确率 ' + Math.round(acc) + '%' +
            (wrongTotal ? ' · 错点 ' + wrongTotal + ' 次' : '') + ' · 点击或按空格重来',
            'yellow'
        );
        RL.sound.play('win');
    }

    RL.onActivate(function () {
        if (cooling) return;
        if (playing) return;
        startGame();
    });

    /* 规则卡第 6 条：按当前 GRADE_CUTS / ACC_CUTS 生成评级说明，手动改阈值后文案自动同步 */
    function renderGradeRule() {
        if (!ruleGradeEl) return;
        ruleGradeEl.textContent =
            '评级以每轮平均用时为准：低于 ' + GRADE_CUTS[0] + ' ms 为 S、低于 ' + GRADE_CUTS[1] + ' ms 为 A、低于 ' +
            GRADE_CUTS[2] + ' ms 为 B、低于 ' + GRADE_CUTS[3] + ' ms 为 C，其余为 D；准确率低于 ' +
            ACC_CUTS[0] + '% / ' + ACC_CUTS[1] + '% 各降一档';
    }

    renderCurrent();
    renderBest();
    renderGradeRule();
})();
