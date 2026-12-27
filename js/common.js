/* ============================================================
   common.js — Reaction Lab V2 公共工具库
   统一提供：存储迁移 / 高精度计时 / 音效 / 评级 / 明细渲染 / 布局 / 事件
   ------------------------------------------------------------
   计时口径（V2 升级）：
   · 刺激出现：在 requestAnimationFrame 内切换 DOM，取该帧时间戳作为
     刺激起始基准，消除 setTimeout 落在帧间造成的显示抖动。
   · 反应动作：优先使用事件自带的 timeStamp（硬件/系统事件时间），
     而非回调执行时的 performance.now()，避免主线程排队带来的误差。
   ============================================================ */
(function (global) {
    'use strict';

    var NS = 'rl2.';        // V2 存储前缀
    var LEGACY_NS = 'rl.';  // V1 存储前缀（读取时自动迁移）

    /* ---------- 本地存储 ---------- */
    var store = {
        get: function (key, legacyKey) {
            var v = null;
            try { v = localStorage.getItem(NS + key); } catch (e) { return null; }
            if (v !== null) return v;

            var legacies = [];
            if (legacyKey) legacies.push(legacyKey);
            legacies.push(LEGACY_NS + key);
            for (var i = 0; i < legacies.length; i++) {
                try {
                    v = localStorage.getItem(legacies[i]);
                    if (v !== null) {
                        localStorage.setItem(NS + key, v);
                        return v;
                    }
                } catch (e2) { /* ignore */ }
            }
            return null;
        },
        set: function (key, value) {
            try { localStorage.setItem(NS + key, String(value)); } catch (e) { /* ignore */ }
        },
        remove: function (key) {
            try { localStorage.removeItem(NS + key); } catch (e) { /* ignore */ }
        },
        clearAll: function () {
            try {
                Object.keys(localStorage)
                    .filter(function (k) {
                        return k.indexOf(NS) === 0 || k.indexOf(LEGACY_NS) === 0;
                    })
                    .forEach(function (k) { localStorage.removeItem(k); });
            } catch (e) { /* ignore */ }
        }
    };

    /* ---------- 基础工具 ---------- */
    var $ = function (id) { return document.getElementById(id); };
    var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
    var rand = function (min, max) { return Math.random() * (max - min) + min; };
    var randInt = function (min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; };
    var pick = function (arr) { return arr[Math.floor(Math.random() * arr.length)]; };

    /* Fisher–Yates 洗牌（原地打乱并返回） */
    function shuffle(arr) {
        for (var i = arr.length - 1; i > 0; i--) {
            var j = Math.floor(Math.random() * (i + 1));
            var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
        }
        return arr;
    }

    /* 从数组中按「袋抽」方式取下一个元素：抽完一轮再补充，保证分布均匀 */
    function makeBag(source) {
        var pool = [];
        return function (avoid) {
            if (!pool.length) {
                pool = shuffle(source.slice());
                /* 避免新一轮第一个元素与上一轮最后一个相同 */
                if (avoid !== undefined && pool.length > 1 && pool[pool.length - 1] === avoid) {
                    var t = pool[pool.length - 1];
                    pool[pool.length - 1] = pool[0];
                    pool[0] = t;
                }
            }
            var v = pool.pop();
            if (avoid !== undefined && v === avoid && pool.length) {
                var first = pool.pop();
                pool.push(v);
                return first;
            }
            return v;
        };
    }

    var min = function (list) {
        return (list && list.length) ? Math.min.apply(null, list) : null;
    };
    var avg = function (list) {
        return (list && list.length)
            ? list.reduce(function (a, b) { return a + b; }, 0) / list.length : null;
    };

    /* 描述性统计：均值 / 最快 / 最慢 / 中位数 / 标准差（总体） */
    function stats(list) {
        if (!list || !list.length) {
            return { count: 0, avg: null, min: null, max: null, median: null, sd: null };
        }
        var n = list.length, sum = 0, lo = Infinity, hi = -Infinity;
        for (var i = 0; i < n; i++) {
            var v = Number(list[i]);
            sum += v;
            if (v < lo) lo = v;
            if (v > hi) hi = v;
        }
        var mean = sum / n;
        var sq = 0;
        for (var j = 0; j < n; j++) {
            var d = Number(list[j]) - mean;
            sq += d * d;
        }
        var sorted = list.map(Number).sort(function (a, b) { return a - b; });
        var mid = Math.floor(n / 2);
        var median = (n % 2) ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
        return {
            count: n, avg: mean, min: lo, max: hi, median: median,
            sd: Math.sqrt(sq / n)
        };
    }

    /* 统一格式化：-- ms / -- % */
    var fmtMs = function (v) {
        return (v === null || v === undefined || v === '--' || v === '' || !isFinite(Number(v)))
            ? '-- ms' : Math.round(Number(v)) + ' ms';
    };
    var fmtPct = function (v) {
        return (v === null || v === undefined || v === '--' || v === '' || !isFinite(Number(v)))
            ? '-- %' : Math.round(Number(v)) + ' %';
    };

    /* ---------- 高精度计时辅助 ---------- */
    /* 事件时间戳：优先取事件对象自带的 timeStamp（相对 timeOrigin）。
       仅接受 [0, now] 区间内的值：旧浏览器返回的 Unix 毫秒（>1e12）或
       时钟偏差导致的“未来时间”一律回退到 performance.now()。 */
    function eventTime(e) {
        var now = performance.now();
        var ts = e && e.timeStamp;
        if (typeof ts === 'number' && ts > 0 && ts <= now) return ts;
        return now;
    }

    /* 在下一帧渲染回调中执行 fn(帧时间戳)，用于刺激的确定性呈现 */
    function onFrame(fn) {
        if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(fn);
        return setTimeout(function () { fn(performance.now()); }, 16);
    }

    /* ---------- 提示条 ---------- */
    function Tip(node) {
        return function (text, tone) {
            node.textContent = text || '';
            node.className = 'flow-tip' + (tone ? ' text-' + tone : '');
        };
    }

    /* ---------- 计时器（rAF 驱动，读数平滑；支持外部时间戳） ---------- */
    function Stopwatch(node, prefix) {
        var raf = 0, t0 = 0, alive = false;
        var label = prefix || '';

        function loop() {
            if (!alive) return;
            var v = Math.max(0, Math.round(performance.now() - t0));
            node.textContent = label + v + ' ms';
            raf = requestAnimationFrame(loop);
        }

        return {
            /* stamp 可传入帧时间戳作为起点 */
            start: function (stamp) {
                cancelAnimationFrame(raf);
                t0 = (typeof stamp === 'number') ? stamp : performance.now();
                alive = true;
                node.textContent = label + '0 ms';
                node.classList.add('visible');
                raf = requestAnimationFrame(loop);
                return t0;
            },
            /* stamp 可传入事件时间戳作为终点；返回取整毫秒 */
            stop: function (stamp) {
                cancelAnimationFrame(raf);
                alive = false;
                node.classList.remove('visible');
                var end = (typeof stamp === 'number') ? stamp : performance.now();
                return Math.max(0, Math.round(end - t0));
            },
            reset: function () {
                cancelAnimationFrame(raf);
                alive = false;
                node.classList.remove('visible');
                node.textContent = '';
            }
        };
    }

    /* ---------- 统一激活事件（主键按下 / 触摸 / 空格） ----------
       排除链接、按钮、折叠面板、开关、键盘等交互元素，避免误触发；
       采用 pointerdown 取代 click，消除鼠标抬起才触发的偏差。 */
    var PASSIVE_SELECTOR = 'a, button, summary, input, label, select, textarea, [data-passive]';

    function isPassiveTarget(target) {
        return !!(target && target.closest && target.closest(PASSIVE_SELECTOR));
    }

    function onActivate(handler) {
        document.addEventListener('pointerdown', function (e) {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            if (isPassiveTarget(e.target)) return;
            handler(e);
        }, { passive: true });

        document.addEventListener('keydown', function (e) {
            if (e.code !== 'Space' && e.key !== ' ') return;
            if (e.repeat) return;
            if (isPassiveTarget(e.target)) return;
            e.preventDefault();
            handler(e);
        });
    }

    /* ---------- 布局：在容器内生成尽量分散、互不重叠的坐标 ---------- */
    function scatter(box, count, size, padding) {
        var w = box.clientWidth || box.offsetWidth;
        var h = box.clientHeight || box.offsetHeight;
        var pad = (padding === undefined) ? size * 0.9 : padding;
        var maxX = Math.max(pad, w - pad);
        var maxY = Math.max(pad, h - pad);
        var pts = [];
        var gap = size * 1.85;
        var SAMPLES = 140;

        for (var i = 0; i < count; i++) {
            var best = null, bestD = -1;
            for (var k = 0; k < SAMPLES; k++) {
                var p = { x: rand(pad, maxX), y: rand(pad, maxY) };
                var d = Infinity;
                for (var j = 0; j < pts.length; j++) {
                    var dd = Math.hypot(p.x - pts[j].x, p.y - pts[j].y);
                    if (dd < d) d = dd;
                }
                if (d > bestD) { bestD = d; best = p; }
                if (d >= gap) break;
            }
            if (!best) best = { x: rand(pad, maxX), y: rand(pad, maxY) };
            pts.push(best);
            /* 自适应放宽间距要求，保证小屏也能放得下 */
            if (bestD < gap) gap = Math.max(size * 0.95, bestD * 0.92);
        }
        return pts;
    }

    /* ---------- 成绩对比：越小越好 / 越大越好 ---------- */
    function betterLower(saved, current) {
        if (current === null || current === undefined || !isFinite(Number(current))) return saved;
        return (saved === null || saved === '--' || Number(current) < Number(saved))
            ? Number(current) : Number(saved);
    }
    function betterHigher(saved, current) {
        if (current === null || current === undefined || !isFinite(Number(current))) return saved;
        return (saved === null || saved === '--' || Number(current) > Number(saved))
            ? Number(current) : Number(saved);
    }

    /* ---------- 评级系统 ---------- */
    var GRADE_META = [
        { grade: 'S', label: '神级反应', tone: 'yellow' },
        { grade: 'A', label: '顶尖水准', tone: 'green' },
        { grade: 'B', label: '表现出色', tone: 'blue' },
        { grade: 'C', label: '中规中矩', tone: 'orange' },
        { grade: 'D', label: '继续加油', tone: 'gray' }
    ];

    function gradeAt(index) {
        var i = Math.max(0, Math.min(GRADE_META.length - 1, Math.round(index)));
        var m = GRADE_META[i];
        return { grade: m.grade, label: m.label, tone: m.tone, index: i };
    }

    /* value: 指标值；cuts: [S, A, B, C] 分界，未达 C 即 D */
    function grade(value, cuts, higherIsBetter) {
        if (value === null || value === undefined || value === '' || !isFinite(Number(value))) return null;
        var v = Number(value), idx = cuts.length;
        if (higherIsBetter) {
            for (var i = 0; i < cuts.length; i++) {
                if (v >= cuts[i]) { idx = i; break; }
            }
        } else {
            for (var j = 0; j < cuts.length; j++) {
                if (v < cuts[j]) { idx = j; break; }
            }
        }
        return gradeAt(idx);
    }

    /* 将评级渲染进节点：<b>S</b><span>神级反应</span> */
    function renderGrade(node, g) {
        if (!node) return;
        if (!g) {
            node.className = 'grade';
            node.innerHTML = '';
            return;
        }
        node.className = 'grade grade-' + g.tone;
        node.innerHTML = '<b>' + g.grade + '</b><span>' + g.label + '</span>';
    }

    /* ---------- 明细可视化：柱状条 / 圆点串 ---------- */
    function bars(container, values, opts) {
        if (!container) return;
        opts = opts || {};
        container.innerHTML = '';
        if (!values || !values.length) return;
        var limit = opts.limit || 24;
        var shown = values.length > limit ? values.slice(values.length - limit) : values;
        var max = Math.max.apply(null, shown);
        var lo = Math.min.apply(null, shown);
        if (!isFinite(max) || max <= 0) return;

        var wrap = document.createElement('div');
        wrap.className = 'bars';
        for (var i = 0; i < shown.length; i++) {
            var v = shown[i];
            var b = document.createElement('div');
            var cls = 'bar';
            if (v === lo) cls += ' is-best';
            else if (v === max && shown.length > 1) cls += ' is-slow';
            b.className = cls;
            b.style.height = Math.max(14, Math.round((v / max) * 100)) + '%';
            b.title = '第 ' + (values.length > limit ? (values.length - shown.length + i + 1) : (i + 1)) + ' 次 · ' + Math.round(v) + ' ms';
            wrap.appendChild(b);
        }
        container.appendChild(wrap);
    }

    /* marks: 数组，元素为 'ok' | 'bad' | 'miss' | 'hold' | null（未进行） */
    function dots(container, marks) {
        if (!container) return;
        container.innerHTML = '';
        if (!marks || !marks.length) return;
        var names = { ok: '正确', bad: '失误', miss: '超时', hold: '成功抑制' };
        var wrap = document.createElement('div');
        wrap.className = 'dots';
        for (var i = 0; i < marks.length; i++) {
            var m = marks[i];
            var d = document.createElement('span');
            d.className = 'dot ' + (m ? 'dot-' + m : 'dot-pending');
            d.title = '第 ' + (i + 1) + ' 次' + (m && names[m] ? ' · ' + names[m] : '');
            wrap.appendChild(d);
        }
        container.appendChild(wrap);
    }

    /* ---------- 音效引擎（Web Audio 合成，仅作结果反馈，不参与刺激呈现） ---------- */
    var sound = (function () {
        var ctx = null;
        var enabled = null;
        var listeners = [];

        function readEnabled() {
            try { return localStorage.getItem(NS + 'sound') === '1'; } catch (e) { return false; }
        }
        function isEnabled() {
            if (enabled === null) enabled = readEnabled();
            return enabled;
        }
        function emit() {
            for (var i = 0; i < listeners.length; i++) {
                try { listeners[i](isEnabled()); } catch (e) { /* ignore */ }
            }
        }
        function setEnabled(v) {
            enabled = !!v;
            try { localStorage.setItem(NS + 'sound', enabled ? '1' : '0'); } catch (e) { /* ignore */ }
            emit();
        }
        function toggle() { setEnabled(!isEnabled()); return enabled; }

        function getCtx() {
            if (!ctx) {
                var AC = window.AudioContext || window.webkitAudioContext;
                if (!AC) return null;
                try { ctx = new AC(); } catch (e) { return null; }
            }
            if (ctx.state === 'suspended' && ctx.resume) {
                try { ctx.resume(); } catch (e) { /* ignore */ }
            }
            return ctx;
        }

        function tone(freq, delay, dur, vol, type, endFreq) {
            var c = getCtx();
            if (!c) return;
            var t0 = c.currentTime + delay;
            var osc = c.createOscillator();
            var gain = c.createGain();
            osc.type = type || 'sine';
            osc.frequency.setValueAtTime(freq, t0);
            if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + dur);
            gain.gain.setValueAtTime(0.0001, t0);
            gain.gain.linearRampToValueAtTime(vol, t0 + Math.min(0.012, dur * 0.2));
            gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
            osc.connect(gain);
            gain.connect(c.destination);
            osc.start(t0);
            osc.stop(t0 + dur + 0.03);
        }

        var PRESETS = {
            ok:    [[880, 0, 0.08, 0.07, 'sine']],
            great: [[988, 0, 0.07, 0.07, 'sine'], [1319, 0.07, 0.13, 0.07, 'sine']],
            fail:  [[196, 0, 0.17, 0.08, 'square'], [147, 0.08, 0.18, 0.06, 'square']],
            early: [[160, 0, 0.2, 0.08, 'sawtooth']],
            tick:  [[620, 0, 0.04, 0.04, 'triangle']],
            start: [[523, 0, 0.07, 0.06, 'sine'], [784, 0.08, 0.12, 0.06, 'sine']],
            win:   [[659, 0, 0.09, 0.07, 'sine'], [880, 0.09, 0.09, 0.07, 'sine'], [1319, 0.18, 0.2, 0.07, 'sine']]
        };

        function play(kind) {
            if (!isEnabled()) return;
            try {
                var seq = PRESETS[kind] || PRESETS.tick;
                for (var i = 0; i < seq.length; i++) tone.apply(null, seq[i]);
            } catch (e) { /* ignore */ }
        }

        function onChange(fn) { if (typeof fn === 'function') listeners.push(fn); }

        return { play: play, isEnabled: isEnabled, setEnabled: setEnabled, toggle: toggle, onChange: onChange };
    })();

    /* 自动在测试页右上角挂载音效开关（主页 / 自带开关的 F1 除外） */
    function mountSoundButton() {
        if (!document.body) return;
        if (document.body.getAttribute('data-sound') === 'off') return;
        if (document.body.getAttribute('data-sound-control') === 'self') return;
        if (document.querySelector('.sound-toggle')) return;

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sound-toggle';
        btn.setAttribute('aria-label', '音效开关');
        btn.innerHTML =
            '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" ' +
            'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/>' +
            '<path class="wave" d="M15.5 8.5a5 5 0 0 1 0 7"/>' +
            '<path class="wave" d="M18.6 5.4a9.2 9.2 0 0 1 0 13.2"/>' +
            '<line class="mute-line" x1="4" y1="4" x2="20" y2="20"/>' +
            '</svg><span class="sound-label"></span>';

        var label = btn.querySelector('.sound-label');
        function sync() {
            var on = sound.isEnabled();
            btn.classList.toggle('is-on', on);
            btn.title = on ? '音效已开启 · 点击关闭' : '音效已关闭 · 点击开启';
            label.textContent = on ? '音效' : '静音';
            btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        }
        btn.addEventListener('click', function () {
            var on = sound.toggle();
            if (on) sound.play('tick');
            sync();
        });
        document.body.appendChild(btn);
        sound.onChange(sync);
        sync();
    }

    /* ---------- 首页：各测试最佳成绩摘要 ---------- */
    function bestSummary(id) {
        var v, p, hc, ac;
        switch (id) {
            case 'basic':
                v = store.get('basic.avg', 'baselineBestAvg');
                return (v === null || v === '') ? null : '平均 ' + fmtMs(v);
            case 'f1':
                v = store.get('f1.best');
                return (v === null || v === '') ? null : '最快 ' + fmtMs(v);
            case 'nogo':
                v = store.get('nogo.best', 'gngBestScores');
                if (!v) return null;
                try {
                    p = JSON.parse(v);
                    var parts = [];
                    if (p.noGoRate !== null && p.noGoRate !== undefined) parts.push('抑制 ' + fmtPct(p.noGoRate));
                    if (p.avgRT !== null && p.avgRT !== undefined) parts.push(fmtMs(p.avgRT));
                    return parts.length ? parts.join(' · ') : null;
                } catch (e) { return null; }
            case 'balls':
                v = store.get('balls.avg', 'reactionBestAvg');
                return (v === null || v === '') ? null : '平均 ' + fmtMs(v);
            case 'hs':
                v = store.get('hs.avg', 'mouseBestAvg');
                if (v === null || v === '') return null;
                hc = store.get('hs.correct', 'mouseBestCorrect') || 0;
                return '平均 ' + fmtMs(v) + (Number(hc) > 0 ? ' · ' + hc + ' 命中' : '');
            case 'arrow':
                v = store.get('arrow.avg', 'bestAvg');
                if (v === null || v === '') return null;
                ac = store.get('arrow.correct', 'bestCorrect') || 0;
                return '平均 ' + fmtMs(v) + (Number(ac) > 0 ? ' · ' + ac + ' 连击' : '');
            case 'recognize':
                var acc = store.get('recognize.accuracy', 'discriminationBestAccuracy');
                var rAvg = store.get('recognize.avg', 'discriminationBestAvg');
                if (acc === null && rAvg === null) return null;
                return '准确 ' + fmtPct(acc) + ' · ' + fmtMs(rAvg);
            case 'sequence':
                var sAvg = store.get('sequence.avg');
                var sAcc = store.get('sequence.accuracy');
                if ((sAvg === null || sAvg === '') && (sAcc === null || sAcc === '')) return null;
                return '平均 ' + fmtMs(sAvg) + ' · 准确 ' + fmtPct(sAcc);
            default:
                return null;
        }
    }

    global.RL = {
        version: '2.0',
        store: store,
        $: $,
        $$: $$,
        rand: rand,
        randInt: randInt,
        pick: pick,
        shuffle: shuffle,
        makeBag: makeBag,
        min: min,
        avg: avg,
        stats: stats,
        fmtMs: fmtMs,
        fmtPct: fmtPct,
        eventTime: eventTime,
        onFrame: onFrame,
        Tip: Tip,
        Stopwatch: Stopwatch,
        onActivate: onActivate,
        scatter: scatter,
        betterLower: betterLower,
        betterHigher: betterHigher,
        grade: grade,
        gradeAt: gradeAt,
        renderGrade: renderGrade,
        bars: bars,
        dots: dots,
        sound: sound,
        bestSummary: bestSummary
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', mountSoundButton);
    } else {
        mountSoundButton();
    }
})(window);
