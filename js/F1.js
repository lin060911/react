/* ============================================================
   F1.js — F1 发车反应测试 V2
   五盏红灯依次亮起 → 随机等待 → 熄灭 / 变绿瞬间发车
   V2：帧级发车起点 / 抢跑提前量 / 发车记录条 / 评级 / 音效统一
   ============================================================ */
(function () {
    'use strict';

    var lights    = document.querySelectorAll('.f1-light');
    var resultEl  = RL.$('result');
    var timerEl   = RL.$('timer');
    var tipEl     = RL.$('tip');
    var bestEl    = RL.$('bestRecord');
    var greenMode = RL.$('greenModeToggle');
    var soundMode = RL.$('soundModeToggle');
    var gradeEl   = RL.$('gradeBadge');
    var historyEl = RL.$('f1History');

    var sw = RL.Stopwatch(timerEl);

    var FIRST_LIGHT_DELAY = 550;   // 点击后首盏灯亮起
    var LIGHT_INTERVAL = 700;      // 每盏灯间隔
    var MIN_GO_DELAY = 600;        // 全亮后随机等待
    var MAX_GO_DELAY = 3000;
    var HUMAN_MIN_REACTION = 100;  // 低于此值判定无效
    var COOLDOWN = 1400;
    var HISTORY_MAX = 8;
    var GRADE_CUTS = [180, 210, 250, 310]; // S / A / B / C

    var STATE = { IDLE: 'idle', SEQUENCE: 'sequence', HOLD: 'hold', GO: 'go', COOLDOWN: 'cooldown' };

    var state = STATE.IDLE;
    var goStamp = 0;         // 发车帧时间戳
    var plannedGoAt = 0;     // 计划发车的 performance.now() 时刻
    var lightTimer = null;
    var goTimer = null;
    var goRaf = 0;
    var history = [];        // { type: 'ok' | 'foul' | 'invalid', ms }

    var best = RL.store.get('f1.best');

    /* ---------- 渲染 ---------- */
    function renderResult(text, tone) {
        resultEl.textContent = text;
        resultEl.className = 'result-big' + (tone ? ' text-' + tone : '');
    }

    function renderBest() {
        bestEl.textContent = '最快成绩：' + RL.fmtMs(best);
    }

    function clearLights() {
        for (var i = 0; i < lights.length; i++) lights[i].className = 'f1-light';
    }

    function renderTip() {
        tipEl.innerHTML = greenMode.checked
            ? '<strong>规则：</strong>5 盏红灯依次亮起 → 随机 0.6s - 3.0s 红灯<span class="text-green">变绿</span> → 变绿瞬间点击<br>提前发车判罚 | 人类极限反应：≥ 100 ms'
            : '<strong>规则：</strong>5 盏红灯依次亮起 → 随机 0.6s - 3.0s 红灯熄灭 → 熄灭瞬间点击<br>提前发车判罚 | 人类极限反应：≥ 100 ms';
    }

    function renderHistory() {
        historyEl.innerHTML = '';
        if (!history.length) return;
        var wrap = document.createElement('div');
        wrap.className = 'run-chips';
        var start = Math.max(0, history.length - HISTORY_MAX);
        for (var i = start; i < history.length; i++) {
            var h = history[i];
            var chip = document.createElement('span');
            if (h.type === 'ok') {
                chip.className = 'run-chip is-ok';
                chip.textContent = h.ms + ' ms';
                chip.title = '有效发车 · ' + h.ms + ' ms';
            } else if (h.type === 'foul') {
                chip.className = 'run-chip is-foul';
                chip.textContent = '抢跑';
                chip.title = h.ms > 0 ? '抢跑 · 提前 ' + h.ms + ' ms' : '抢跑';
            } else {
                chip.className = 'run-chip is-invalid';
                chip.textContent = '无效';
                chip.title = '无效成绩（< 100 ms）';
            }
            wrap.appendChild(chip);
        }
        historyEl.appendChild(wrap);
    }

    /* ---------- 音效开关（与全局音效状态同步） ---------- */
    function syncSoundSwitch() { soundMode.checked = RL.sound.isEnabled(); }
    soundMode.addEventListener('change', function () {
        RL.sound.setEnabled(soundMode.checked);
        if (soundMode.checked) RL.sound.play('tick');
    });
    RL.sound.onChange(syncSoundSwitch);

    /* ---------- 流程 ---------- */
    function reset() {
        clearTimeout(lightTimer);
        clearTimeout(goTimer);
        cancelAnimationFrame(goRaf);
        lightTimer = goTimer = null;
        clearLights();
        sw.reset();
        goStamp = 0;
        plannedGoAt = 0;
    }

    function startTest() {
        reset();
        state = STATE.SEQUENCE;
        RL.renderGrade(gradeEl, null);
        renderResult(greenMode.checked ? '等待红灯变绿' : '等待红灯熄灭', 'yellow');

        var idx = 0;
        function nextLight() {
            if (state !== STATE.SEQUENCE) return;
            if (idx < lights.length) {
                lights[idx].classList.add('active');
                RL.sound.play('tick');
                idx++;
                lightTimer = setTimeout(nextLight, LIGHT_INTERVAL);
                return;
            }
            /* 五灯全亮 → 随机保持 */
            state = STATE.HOLD;
            var wait = RL.rand(MIN_GO_DELAY, MAX_GO_DELAY);
            plannedGoAt = performance.now() + wait;
            goTimer = setTimeout(function () {
                goTimer = null;
                if (state !== STATE.HOLD) return;
                /* 在下一帧内完成熄灯 / 变绿，并以帧时间戳作为发车起点 */
                goRaf = RL.onFrame(function (ts) {
                    if (state !== STATE.HOLD) return;
                    state = STATE.GO;
                    if (greenMode.checked) {
                        for (var k = 0; k < lights.length; k++) {
                            lights[k].classList.remove('active');
                            lights[k].classList.add('green');
                        }
                    } else {
                        clearLights();
                    }
                    RL.sound.play('great');
                    goStamp = ts;
                    renderResult('发车！', 'green');
                    sw.start(ts);
                });
            }, wait);
        }

        lightTimer = setTimeout(nextLight, FIRST_LIGHT_DELAY);
    }

    function afterResult() {
        state = STATE.COOLDOWN;
        setTimeout(function () {
            if (state !== STATE.COOLDOWN) return;
            state = STATE.IDLE;
            renderResult('点击屏幕或按空格键开始', 'gray');
        }, COOLDOWN);
    }

    function judge(e) {
        var now = RL.eventTime(e);

        /* 灯未灭就点击 → 抢跑判罚，并给出提前量 */
        if (state === STATE.SEQUENCE || state === STATE.HOLD) {
            var earlyBy = plannedGoAt ? Math.max(0, Math.round(plannedGoAt - now)) : 0;
            reset();
            history.push({ type: 'foul', ms: earlyBy });
            if (history.length > HISTORY_MAX) history.shift();
            renderHistory();
            RL.sound.play('early');
            renderResult('提前发车 · 判罚' + (earlyBy > 0 ? '（提前 ' + earlyBy + ' ms）' : ''), 'red');
            RL.renderGrade(gradeEl, null);
            afterResult();
            return;
        }

        if (state !== STATE.GO) return;

        var reaction = sw.stop(now);
        clearLights();
        state = STATE.COOLDOWN;
        plannedGoAt = 0;

        if (reaction < HUMAN_MIN_REACTION) {
            history.push({ type: 'invalid', ms: reaction });
            if (history.length > HISTORY_MAX) history.shift();
            renderHistory();
            RL.renderGrade(gradeEl, null);
            renderResult('❌ 无效成绩（< 100 ms）', 'red');
            RL.sound.play('fail');
        } else {
            history.push({ type: 'ok', ms: reaction });
            if (history.length > HISTORY_MAX) history.shift();
            renderHistory();
            renderResult(reaction + ' ms', 'green');
            RL.renderGrade(gradeEl, RL.grade(reaction, GRADE_CUTS));
            best = RL.betterLower(best, reaction);
            RL.store.set('f1.best', Math.round(best));
            renderBest();
            RL.sound.play('win');
        }
        afterResult();
    }

    /* ---------- 交互 ---------- */
    RL.onActivate(function (e) {
        if (state === STATE.IDLE) { startTest(); return; }
        judge(e);
    });

    greenMode.addEventListener('change', function () {
        renderTip();
        if (state === STATE.IDLE) {
            renderResult('点击屏幕或按空格键开始', 'gray');
        }
    });

    renderTip();
    renderBest();
    renderHistory();
    syncSoundSwitch();
})();
