/* 물류센터 지도 — 물류센터 DB(수도권·천안·영남권) / 거래사례 / 공급 파이프라인 / 물류창고업 등록 (카카오맵) */
(function () {
  'use strict';

  var CFG = window.MAP_CONFIG || {};
  var PW_KEY = 'lmap_pw_v1';
  var PAGE = 200;

  // 권역 색은 이름으로 고정(권역이 늘어도 기존 색이 바뀌지 않게). 8·9는 영남권(2026-11-28 추가)
  var REGION_FIXED = { '1.동남권': '#2747a8', '2.남부권': '#0e8f7b', '3.중앙권': '#d4682a', '4.서부권': '#7a4fb5', '5.서북권': '#c8302f',
    '6.충남천안권': '#1b88ad', '7.기타권': '#a26a00', '8.부울경권': '#3aa564', '9.대경권': '#862e9c' };
  var REGION_COLORS = ['#2747a8', '#0e8f7b', '#d4682a', '#7a4fb5', '#c8302f', '#1b88ad', '#a26a00', '#7b8494', '#3aa564', '#e5484d'];
  var GRADE_COLORS = { '굿딜': '#1f7a4d', '평범': '#3354c4', '별로': '#c8302f', 'KS captive': '#7b8494', '진행중': '#d4682a', '기타': '#8a3ffc' };
  var AREA_CHIPS = { centers: [0, 5000, 10000, 20000, 30000, 50000], deals: [0, 10000, 20000, 30000], wh: [0, 1000, 3000, 10000, 30000], pipe: [0, 5000, 10000, 20000, 30000] };
  // 공급 파이프라인 상태(시트 '상태' 값 → 표시 이름). 장기미착공·지연은 기본 숨김(칩을 눌러야 표시)
  var PIPE_STATUS = [
    { k: '공사중', raw: ['공사중'], c: '#d4682a', on: true },
    { k: '준공 임박', raw: ['준공 임박(예상 경과)', '준공 임박'], c: '#c8302f', on: true },
    { k: '최근 준공', raw: ['사용승인'], c: '#1f7a4d', on: true },
    { k: '미착공', raw: ['미착공'], c: '#3354c4', on: true, note: '허가 후 3년 이내' },
    { k: '지연·중단 의심', raw: ['지연·중단 의심'], c: '#a26a00', on: false, note: '예상 준공 시점이 1년 넘게 지남' },
    { k: '장기미착공', raw: ['장기미착공'], c: '#9aa3b2', on: false, note: '허가 후 3년 넘게 미착공' }
  ];
  // 물류센터 DB 지도 ↔ 공급 파이프라인 지도에 서로를 '작은 점'으로 함께 표시(클릭·마우스오버 없음)
  var GHOST_PIPE = ['공사중', '준공 임박', '최근 준공', '미착공'];
  var GHOST_ON = { pipe: true, centers: true };

  var S = {
    data: null, tab: 'centers', map: null, dots: [], info: null, limit: PAGE,
    sel: { centers: null, deals: null, wh: null, pipe: null },
    f: {
      centers: { min: 10000, max: null, regions: {}, lp: false, q: '', sort: 'area', dir: -1 },
      deals: { min: null, max: null, grades: {}, years: {}, types: {}, q: '', sort: 'when', dir: -1 },
      wh: { min: null, max: null, groups: {}, regions: {}, q: '', sort: 'area', dir: -1 },
      pipe: { min: null, max: null, statuses: {}, regions: {}, years: {}, q: '', sort: 'dueSort', dir: 1 }
    }
  };

  /* ---------------- 유틸 ---------------- */
  function $(id) { return document.getElementById(id); }
  function store(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* 저장 불가 환경 */ } }
  function loadStore(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function num(v) { var n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isNaN(n) ? null : n; }
  function fmt(n) { return n == null ? '-' : Math.round(n).toLocaleString('ko-KR'); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function ymd(s) { s = String(s || '').trim(); var m = /^(\d{4})[-.]?(\d{2})[-.]?(\d{2})$/.exec(s); return m ? m[1] + '.' + m[2] + '.' + m[3] : s; }
  function has(s) { s = String(s == null ? '' : s).trim(); return s !== '' && s !== '-' && s !== '0' && s !== '??'; }
  function clean(s) { return has(s) ? String(s).trim() : ''; }
  // 시트의 '소재지(지번)'이 비어 있을 때 광역·시군·구읍면·동리·본번·부번 칸으로 지번 주소를 만든다
  function lotAddr(C, r, lot) {
    var sido = clean(g(C, r, '광역(특별)시·도')), parts = [sido];
    ['시군', '구읍면', '동리'].forEach(function (n) {
      var v = clean(g(C, r, n));
      if (!v || v === '-' || parts.indexOf(v) >= 0) return;
      if (n === '시군' && /광역시|특별시/.test(sido) && /시$/.test(v)) return; // 예: 인천광역시 + '인천시'
      parts.push(v);
    });
    if (parts.length < 2) return '';
    return parts.filter(Boolean).join(' ') + (lot ? ' ' + lot + '번지' : '');
  }
  function stripNo(s) { return String(s || '').replace(/^\d+\./, ''); }
  function index(headers) { var m = {}; headers.forEach(function (h, i) { h = String(h).trim(); if (m[h] === undefined) m[h] = i; }); return m; }
  function g(set, row, name) { var i = set.ix[name]; return i === undefined ? '' : (row.v[i] == null ? '' : String(row.v[i])); }
  function dist(a, b) {
    var R = 6371000, toR = Math.PI / 180;
    var dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  function hasXY(r) { return typeof r.lat === 'number' && typeof r.lng === 'number' && r.lat && r.lng; }

  /* ---------------- 시작 ---------------- */
  function boot() {
    bindStatic();
    if (!CFG.apiUrl) { showGate('config.js에 apiUrl(Apps Script 웹 앱 주소)이 비어 있습니다.'); return; }
    var saved = loadStore(PW_KEY);
    if (saved) unlock(saved, true); else showGate('');
  }

  function bindStatic() {
    $('gateForm').addEventListener('submit', function (e) { e.preventDefault(); unlock($('pw').value, false); });
    $('logout').addEventListener('click', function () { store(PW_KEY, null); location.reload(); });
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
    });
    $('more').addEventListener('click', function () { S.limit += PAGE; renderList(filtered()); });
  }

  function showGate(msg) {
    $('gate').hidden = false;
    $('gateErr').textContent = msg || '';
    setTimeout(function () { try { $('pw').focus(); } catch (e) { /* noop */ } }, 50);
  }

  function unlock(pw, silent) {
    if (!pw) return;
    $('go').disabled = true;
    $('gateErr').textContent = silent ? '' : '불러오는 중…';
    var url = CFG.apiUrl + (CFG.apiUrl.indexOf('?') >= 0 ? '&' : '?') + 'k=' + encodeURIComponent(pw) + '&dev=' + devId() + '&kind=' + encodeURIComponent(devKind()) + '&t=' + Date.now();
    fetch(url, { redirect: 'follow' }).then(function (r) { return r.json(); }).then(function (d) {
      $('go').disabled = false;
      if (!d || !d.ok) {
        if (silent) store(PW_KEY, null);
        showGate((d && d.message) || '데이터를 불러오지 못했습니다.');
        return;
      }
      if (!silent && $('remember').checked) store(PW_KEY, pw);
      $('gate').hidden = true;
      S.pw = pw;
      logAccess();
      loadComments();
      prep(d);
      renderNews(d.news || []);
      S.kakaoKey = CFG.kakaoKey || d.kakaoJsKey || '';
      loadKakao(function () { initMap(); if (S.view !== 'mkt') switchTab(S.tab); else S.mapC = S.map.getCenter(); });
    }).catch(function (err) {
      $('go').disabled = false;
      showGate('서버에 연결하지 못했습니다. (' + (err && err.message ? err.message : err) + ')');
    });
  }

  // 접속 기록: 비밀번호가 맞으면 한 번, 기기·브라우저와 대략적 지역(시·도/시군구, 통신사)을 지도 서버로 보냄. IP 자체는 보내지 않음
  function devId() {
    var id = loadStore('lmap_dev');
    if (!id) { id = Math.random().toString(36).slice(2, 10); store('lmap_dev', id); }
    return id;
  }
  function devKind() {
    var ua = navigator.userAgent || '';
    var dev = /iPad|Tablet/.test(ua) ? '태블릿' : /Mobi|Android|iPhone/.test(ua) ? '모바일' : 'PC';
    var os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '기타';
    var br = /Edg\//.test(ua) ? 'Edge' : /Whale/.test(ua) ? 'Whale' : /SamsungBrowser/.test(ua) ? '삼성 인터넷' : /KAKAOTALK/i.test(ua) ? '카카오톡' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '기타';
    return dev + ' · ' + os + ' · ' + br;
  }
  function logAccess() {
    try {
      var tz = ''; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { }
      var base = CFG.apiUrl + (CFG.apiUrl.indexOf('?') >= 0 ? '&' : '?') + 'log=1&k=' + encodeURIComponent(S.pw || '') + '&dev=' + devId() +
        '&kind=' + encodeURIComponent(devKind()) + '&scr=' + screen.width + 'x' + screen.height + '&tz=' + encodeURIComponent(tz);
      var enc = encodeURIComponent;
      var send = function (g) {
        g = g || {};
        fetch(base + '&country=' + enc(g.country || '') + '&region=' + enc(g.region || '') + '&city=' + enc(g.city || '') + '&isp=' + enc(g.isp || '') + '&t=' + Date.now(), { redirect: 'follow' }).catch(function () { });
      };
      var geo = function (url, pick) {   // 4초 안에 답이 없으면 지역 없이 기록
        return Promise.race([fetch(url).then(function (r) { return r.json(); }).then(pick), new Promise(function (res, rej) { setTimeout(function () { rej(new Error('timeout')); }, 4000); })]);
      };
      geo('https://ipapi.co/json/', function (j) { if (!j || j.error) throw new Error('ipapi'); return { country: j.country_name, region: j.region, city: j.city, isp: j.org }; })
        .catch(function () { return geo('https://ipwho.is/', function (j) { if (!j || j.success === false) throw new Error('ipwho'); return { country: j.country, region: j.region, city: j.city, isp: j.connection && (j.connection.isp || j.connection.org) }; }); })
        .catch(function () { return {}; })
        .then(send);
    } catch (e) { /* 기록 실패는 무시 */ }
  }

  function loadKakao(cb) {
    if (window.kakao && window.kakao.maps && window.kakao.maps.Map) { cb(); return; }
    if (!S.kakaoKey) { fatal('카카오 JavaScript 키가 없습니다. Apps Script 스크립트 속성 KAKAO_JS_KEY를 확인하세요.'); return; }
    var s = document.createElement('script');
    s.src = 'https://dapi.kakao.com/v2/maps/sdk.js?autoload=false&libraries=services&appkey=' + encodeURIComponent(S.kakaoKey);
    s.onload = function () {
      try { window.kakao.maps.load(cb); } catch (e) { fatal('카카오 지도를 불러오지 못했습니다. JavaScript 키와 사이트 도메인 등록을 확인하세요.'); }
    };
    s.onerror = function () { fatal('카카오 지도 스크립트를 불러오지 못했습니다. JavaScript 키와 사이트 도메인 등록을 확인하세요.'); };
    document.head.appendChild(s);
  }

  function fatal(msg) {
    $('map').innerHTML = '<div style="padding:24px;color:#c62828">' + esc(msg) + '</div>';
  }

  /* ---------------- 층별 면적('층별 면적' 탭, 건축물대장PK로 연결) ---------------- */
  // 라지플레이트 기준(가장 넓은 층 면적, 평) — 패널에서 3·4·5·6천평 중 선택, 브라우저에 기억
  var LP_STEPS = [3000, 4000, 5000, 6000];
  S.lpT = Number(loadStore('lmap_lp')) || 4000;
  if (LP_STEPS.indexOf(S.lpT) < 0) S.lpT = 4000;
  function applyLp() {
    if (!S.data || !S.data.centers) return;
    S.data.centers.rows.forEach(function (r) { r.lp = (r.fls || []).some(function (d) { return d.rep >= S.lpT; }); });
  }
  function setLpT(t) { S.lpT = t; store('lmap_lp', String(t)); applyLp(); }
  function flSet(s) { var m = {}; String(s || '').split(',').forEach(function (x) { x = x.trim(); if (x) m[x] = 1; }); return m; }
  // r.fls = [{ name, rec, rep, temp, cold, part }] (본 동 + 하위 동), r.rep = 가장 넓은 층 면적(동 중 최대), r.lp = 가장 넓은 층이 기준 이상인 동이 있으면 true(applyLp)
  function joinFloors(F, C, r) {
    r.fls = []; r.rep = 0; r.lp = false;
    if (!F || !F.byPk) return;
    if (!F.ix) F.ix = index(F.headers);
    [r.v].concat(r.kids || []).forEach(function (v, i) {
      var pk = clean(g(C, { v: v }, '건축물대장PK')), rec = pk && F.byPk[pk];
      if (!rec) return;
      var fr = { v: rec }, rp = num(g(F, fr, '최대층 면적(평)')) || 0;   // 사용자 요청(11/27): 대표층 대신 가장 넓은 층 기준
      r.fls.push({ name: clean(g(F, fr, '동명(대장)')) || clean(g(C, { v: v }, '건물명')) || (i ? '하위 동 ' + i : r.name), rec: fr, rep: rp,
        temp: clean(g(F, fr, '상온/저온(대장)')), cold: flSet(g(F, fr, '저온층')), part: flSet(g(F, fr, '일부 저온층')) });
      if (rp > r.rep) r.rep = rp;
    });
    r.lp = r.fls.some(function (d) { return d.rep >= S.lpT; });
  }
  // '층별 면적(평)' 문자열("B1 6,315 / 1F 906* / 2F 3,446") → 위층부터 [{ fl, area, x(창고층 외 작은 층) }]
  function parseFloors(s) {
    return String(s || '').split('/').map(function (t) {
      var m = /^\s*(\S+)\s+([\d,.]+)(\*?)\s*$/.exec(t);
      return m ? { fl: m[1], area: num(m[2]) || 0, x: !!m[3] } : null;
    }).filter(Boolean).reverse();
  }
  function floorBox(r) {
    if (!r.fls || !r.fls.length) return '';
    var F = S.data.floors, multi = r.fls.length > 1, asOf = '';
    var h = '<div class="box mt"><h4>층별 면적' + (multi ? ' <span class="muted">· ' + r.fls.length + '개 동</span>' : '') + '<span class="flwarn">⚠ 건축물대장 기준으로, 실제 층 구성·면적·상온/저온과 다를 수 있습니다</span></h4><div class="flgrid' + (multi ? '' : ' one') + '">';
    var mx = 1;   // 막대 길이는 단지 전체에서 같은 기준(가장 큰 층)으로
    r.fls.forEach(function (d) { d.fl = parseFloors(g(F, d.rec, '층별 면적(평)')); d.fl.forEach(function (x) { if (x.area > mx) mx = x.area; }); });
    r.fls.forEach(function (d) {
      var G = function (n) { return clean(g(F, d.rec, n)); };
      var fl = d.fl;
      asOf = asOf || G('조회일');
      var lp = d.rep >= S.lpT, tc = /^저온/.test(d.temp) ? 'cold' : /^복합/.test(d.temp) ? 'mix' : 'amb';
      h += '<div class="flcard"><div class="flhead">' + (multi ? '<b>' + esc(d.name) + '</b>' : '') +
        (d.temp ? '<span class="tbadge ' + tc + '" title="건축물대장 층별 용도 기준">' + esc(d.temp.replace(/\s*\([^)]*\)\s*$/, '')) + '</span>' : '') +
        (lp ? '<span class="lpbadge">라지플레이트</span>' : '') + '</div>';
      h += '<div class="flstats">' + [
        ['최대층', has(G('최대층 면적(평)')) ? G('최대층') + ' ' + G('최대층 면적(평)') + '평' : '-'],
        ['1층', has(G('1층 면적(평)')) ? G('1층 면적(평)') + '평' : '-'],
        ['창고층', has(G('창고층 수')) ? G('창고층 수') + '개' : '-']
      ].map(function (p) { return '<span><em>' + p[0] + '</em>' + esc(p[1]) + '</span>'; }).join('') + '</div>';
      if (fl.length) {
        h += '<div class="flstack">';
        fl.forEach(function (x) {
          var c = d.cold[x.fl] ? 'c' : d.part[x.fl] ? 'p' : '';
          h += '<div class="flrow' + (x.x ? ' x' : '') + (c ? ' ' + c : '') + '" title="' + esc(x.fl + ' ' + fmt(x.area) + '평' + (c === 'c' ? ' · 저온' : c === 'p' ? ' · 일부 저온' : '') + (x.x ? ' (창고층 외)' : '')) + '"><span class="fll">' + esc(x.fl) + '</span><span class="flbar"><i style="width:' + Math.max(1, x.area / mx * 100).toFixed(1) + '%"></i></span><span class="flv">' + fmt(x.area) + '</span><span class="flt">' + (c === 'c' ? '저온' : c === 'p' ? '일부 저온' : '') + '</span></div>';
        });
        h += '</div>';
      }
      h += '</div>';
    });
    h += '</div><p class="fllegend"><span><i class="sq amb"></i>상온</span><span><i class="sq c"></i>저온층(층 면적 절반 이상)</span><span><i class="sq p"></i>일부 저온층</span><span><i class="sq x"></i>창고층 외 작은 층(램프·사무 등)</span></p>' +
      '<p class="flnote">건축물대장 층별개요 기준' + (asOf ? '(' + esc(ymd(asOf)) + ' 조회)' : '') + ' · 라지플레이트 = 가장 넓은 층 ' + fmt(S.lpT) + '평 이상(오른쪽 패널에서 변경) · 저온은 층별 용도(냉동·냉장·저온·정온) 기준이라 준공 후 임차인이 설치한 저온 설비는 빠질 수 있음</p></div>';
    return h;
  }

  /* ---------------- 데이터 가공 ---------------- */
  function prep(d) {
    var C = d.centers, D = d.deals;
    C.ix = index(C.headers); D.ix = index(D.headers);
    var regions = {};
    C.rows.forEach(function (r) {
      r.kind = 'centers'; r.id = 'c' + r.r;
      r.name = g(C, r, '건물명') || '(이름 없음)';
      r.area = num(g(C, r, '연면적(평)')) || 0;
      r.region = clean(g(C, r, '권역')) || '미상';
      r.owner = clean(g(C, r, '현 소유자'));
      r.demolished = has(g(C, r, '멸실일자'));
      r.done = g(C, r, '준공일');
      var bon = clean(g(C, r, '본번')), bu = clean(g(C, r, '부번')), dong = clean(g(C, r, '동리')) || clean(g(C, r, '구읍면'));
      var lot = bon && bon !== '0' ? bon + (bu && bu !== '0' ? '-' + bu : '') : '';
      r.jibun = clean(g(C, r, '소재지(지번)')) || lotAddr(C, r, lot);
      r.text = [r.name, r.owner, g(C, r, '매도인(or 시행자)'), g(C, r, '소재지(도로명)'), g(C, r, '소재지(지번)'), g(C, r, '비고'),
        g(C, r, '광역(특별)시·도'), g(C, r, '시군'), g(C, r, '구읍면'), dong, lot, dong && lot ? dong + lot : ''].join(' ').toLowerCase();
      regions[r.region] = (regions[r.region] || 0) + 1;
      joinFloors(d.floors, C, r);
    });
    C.regionList = Object.keys(regions).sort();
    C.regionColor = {};
    C.regionList.forEach(function (k, i) { C.regionColor[k] = REGION_FIXED[k] || REGION_COLORS[i % REGION_COLORS.length]; S.f.centers.regions[k] = true; });

    var types = {}, years = {};
    var typeCol = D.headers[1] !== undefined ? 1 : null;  // 'No' 열 = 구분(VA/Core/NPL…)
    D.rows.forEach(function (r) {
      r.kind = 'deals'; r.id = 'd' + r.r;
      r.name = g(D, r, '프로젝트') || '(이름 없음)';
      r.area = num(g(D, r, '연면적(평)')) || 0;
      r.when = clean(g(D, r, '거래시기'));
      r.year = yearOf(r.when);
      r.type = typeCol !== null ? (clean(r.v[typeCol]) || '기타') : '기타';
      r.price = num(g(D, r, '매매가(억원)'));
      r.text = [r.name, g(D, r, '주소'), g(D, r, '매도자'), g(D, r, '매수자'), g(D, r, '투자자'), g(D, r, '주요 임차인'), g(D, r, '비고')].join(' ').toLowerCase();
      types[r.type] = 1; years[r.year] = 1;
    });
    D.typeList = Object.keys(types).sort(function (a, b) { return a === '기타' ? 1 : b === '기타' ? -1 : a.localeCompare(b); });
    D.yearList = Object.keys(years).sort(function (a, b) { return a === '진행중' ? -1 : b === '진행중' ? 1 : b.localeCompare(a); });
    D.typeList.forEach(function (k) { S.f.deals.types[k] = true; });
    setPeriod(D, S.f.deals.period || '5y');   // 기본: 최근 5개년 + 진행중
    (D.grades || Object.keys(GRADE_COLORS)).forEach(function (k) { S.f.deals.grades[k] = true; });

    S.data = d;
    var up = function (s) { return String(s || '').replace(/^Update\s*:\s*/i, ''); };
    S.stampText = { centers: 'DB ' + (up(C.updated) || '-') + ' 기준', deals: '거래사례 ' + (up(D.updated) || '-') + ' 기준' };
    $('stamp').textContent = '불러온 시각 ' + (d.generatedAt || '');
    setSrc(S.tab);
  }

  // 거래시기 기간: '5y' = 진행중 + 올해 포함 최근 5개 연도, 'all' = 전체
  var RECENT_YEARS = 5;
  function recentFrom() { return new Date().getFullYear() - RECENT_YEARS + 1; }
  function setPeriod(D, p) {
    var f = S.f.deals, from = recentFrom();
    f.period = p;
    D.yearList.forEach(function (k) { f.years[k] = p === 'all' || k === '진행중' || (/^\d{4}$/.test(k) && +k >= from); });
  }
  function periodOf(D) {
    var f = S.f.deals, from = recentFrom();
    var isAll = D.yearList.every(function (k) { return f.years[k]; });
    var is5 = D.yearList.every(function (k) { return !!f.years[k] === (k === '진행중' || (/^\d{4}$/.test(k) && +k >= from)); });
    return isAll ? 'all' : is5 ? '5y' : 'custom';
  }

  function yearOf(w) {
    if (!w) return '미상';
    if (w.indexOf('진행') >= 0) return '진행중';
    var m = /^(\d{2})\.\dQ/.exec(w) || /^(\d{2})[.\-년]/.exec(w);
    if (m) return '20' + m[1];
    m = /(20\d{2})/.exec(w);
    return m ? m[1] : '미상';
  }

  /* ---------------- 지도 ---------------- */
  function initMap() {
    if (S.map) return;
    var k = window.kakao.maps;
    S.map = new k.Map($('map'), { center: new k.LatLng(37.33, 127.22), level: 10 });
    S.map.addControl(new k.ZoomControl(), k.ControlPosition.BOTTOMRIGHT);   // 오른쪽 위 도구 버튼과 겹치지 않게 아래로
    // 일반 / 위성(스카이뷰 + 도로·지명) 전환 — 마지막 선택을 기억
    function setMapType(t) {
      S.map.setMapTypeId(t === 'sky' ? k.MapTypeId.HYBRID : k.MapTypeId.ROADMAP);
      [].forEach.call($('maptype').querySelectorAll('button'), function (b) { b.classList.toggle('on', b.getAttribute('data-t') === t); });
      store('lmap_type', t === 'sky' ? 'sky' : null);
    }
    [].forEach.call($('maptype').querySelectorAll('button'), function (b) {
      b.addEventListener('click', function () { setMapType(b.getAttribute('data-t')); });
    });
    if (loadStore('lmap_type') === 'sky') setMapType('sky');
    // 전체화면 — 필터·지도·범례 카드를 화면 가득 (Esc 또는 ✕로 닫기)
    var mapCard = document.querySelector('.map-card'), fsb = $('fsbtn');
    function fsOn() { return mapCard.classList.contains('fs'); }
    function setFs(on) {
      var c = S.map.getCenter();
      mapCard.classList.toggle('fs', on);
      document.body.classList.toggle('fs-lock', on);
      fsb.textContent = on ? '✕' : '⛶';
      fsb.title = on ? '전체화면 닫기 (Esc)' : '전체화면';
      fsb.setAttribute('aria-label', fsb.title);
      setTimeout(function () { S.map.relayout(); S.map.setCenter(c); }, 80);
    }
    fsb.addEventListener('click', function () {
      var on = !fsOn();
      try {
        if (on && mapCard.requestFullscreen) mapCard.requestFullscreen().catch(function () {});
        if (!on && document.fullscreenElement) document.exitFullscreen().catch(function () {});
      } catch (e) { }
      setFs(on);
    });
    document.addEventListener('fullscreenchange', function () { if (!document.fullscreenElement && fsOn()) setFs(false); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && fsOn() && !document.fullscreenElement) setFs(false); });
    k.event.addListener(S.map, 'zoom_changed', function () { hideHover(); resizeDots(); });
    k.event.addListener(S.map, 'click', function (e) {
      if (S.mode === 'measure') { measureClick(e.latLng); return; }
      if (S.mode === 'rv') { closeAddr(); openRoadviewAt(e.latLng); return; }
      closeInfo(); closeAddr();
    });
    k.event.addListener(S.map, 'mousemove', function (e) { if (S.mode === 'measure') measureMove(e.latLng); });
    initMapTools(k);
    setTimeout(function () { geoGet('index.json', function () { }); }, 2500);   // 첫 검색이 기다리지 않도록 지역 목록을 미리 받아 둠
    // 우클릭 → 그 위치 주소 / 모바일은 길게 누르기(0.6초)
    k.event.addListener(S.map, 'rightclick', function (e) { if (S.mode === 'measure') { measureEnd(); return; } showAddrAt(e.latLng); });
    var mapEl = $('map'), lp = null;
    mapEl.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    mapEl.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) { clearTimeout(lp && lp.t); lp = null; return; }
      var t0 = e.touches[0], x = t0.clientX, y = t0.clientY;
      clearTimeout(lp && lp.t);
      lp = { x: x, y: y, t: setTimeout(function () {
        var r = mapEl.getBoundingClientRect(), pr = S.map.getProjection && S.map.getProjection();
        if (!pr) return;
        if (S.mode) return;
        showAddrAt(pr.coordsFromContainerPoint(new k.Point(x - r.left, y - r.top)));
      }, 600) };
    }, { passive: true });
    var lpCancel = function (e) {
      if (!lp) return;
      if (e && e.type === 'touchmove') { var t = e.touches[0]; if (Math.abs(t.clientX - lp.x) < 10 && Math.abs(t.clientY - lp.y) < 10) return; }
      clearTimeout(lp.t); lp = null;
    };
    mapEl.addEventListener('touchmove', lpCancel, { passive: true });
    mapEl.addEventListener('touchend', lpCancel);
    mapEl.addEventListener('touchcancel', lpCancel);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeAddr(); });
  }

  function zoomFactor() {
    var lv = S.map ? S.map.getLevel() : 10;
    return lv >= 12 ? 0.85 : lv <= 6 ? 1.15 : 1;
  }
  // 원 크기: 연면적에 따라 아주 약간만 차이(약 9~15px)
  function baseSize(area) { var t = (Math.sqrt(area || 0) - 30) / 360; return 9 + 6 * Math.max(0, Math.min(1, t)); }
  function dotSize(area) { return baseSize(area) * zoomFactor(); }
  function colorOf(r) {
    if (r.kind === 'wh') return S.data.wh.color[r.group] || WH_UNCLS;
    if (r.kind === 'pipe') return S.data.pipe.color[r.status] || '#888';
    if (r.kind === 'centers') return S.data.centers.regionColor[r.region] || '#888';
    return GRADE_COLORS[r.grade] || GRADE_COLORS['기타'];
  }

  function draw() {
    var k = window.kakao.maps;
    S.dots.forEach(function (d) { d.ov.setMap(null); });
    S.dots = [];
    closeInfo();
    var list = filtered();
    var onMap = list.filter(hasXY).sort(function (a, b) { return b.area - a.area; });
    // 같은 위치(약 35m 안)의 센터는 원 하나로 묶음 — 원 크기·색은 가장 큰 센터 기준
    var byKey = {}, clusters = [];
    S.clusterOf = {};
    onMap.forEach(function (r) {
      var key = Math.round(r.lat * 3000) + '_' + Math.round(r.lng * 2500);
      if (!byKey[key]) { byKey[key] = { rs: [] }; clusters.push(byKey[key]); }
      byKey[key].rs.push(r);
      S.clusterOf[r.id] = byKey[key];
    });
    clusters.forEach(function (cl, i) {
      var r = cl.rs[0];
      cl.rep = r;
      var el = document.createElement('div');
      el.className = 'dot' + (cl.rs.length > 1 ? ' multi' : '') + (cl.rs.indexOf(S.sel[S.tab]) >= 0 ? ' sel' : '');
      if (cl.rs.length > 1) el.setAttribute('data-n', cl.rs.length);
      var sz = dotSize(r.area);
      el.style.width = el.style.height = sz + 'px';
      el.style.background = colorOf(r);
      el.addEventListener('mouseenter', function () { showHover(cl.rs); });
      el.addEventListener('mouseleave', hideHover);
      el.addEventListener('click', function (e) { e.stopPropagation(); if (cl.rs.length > 1) openCluster(cl, true); else select(r, false); });
      var ov = new k.CustomOverlay({ position: new k.LatLng(r.lat, r.lng), content: el, xAnchor: 0.5, yAnchor: 0.5, zIndex: 10 + i, clickable: true });
      ov.setMap(S.map);
      S.dots.push({ ov: ov, el: el, r: r, rs: cl.rs });
    });
    var noXY = list.length - onMap.length;
    var tip = $('maptip');
    tip.style.display = noXY ? 'block' : 'none';
    tip.textContent = noXY ? '좌표가 없는 ' + noXY + '곳은 아래 목록에만 표시됩니다' : '';
    renderCount(list, onMap.length);
    renderKpis(list);
    renderPanel();
    $('whCharts').hidden = S.tab !== 'wh';
    if (S.tab === 'wh') whCharts();
    $('dealCharts').hidden = S.tab !== 'deals';
    if (S.tab === 'deals') dealCharts();
    S.limit = PAGE;
    renderList(list);
    if (S.sel[S.tab] && hasXY(S.sel[S.tab]) && list.indexOf(S.sel[S.tab]) >= 0) openInfo(S.sel[S.tab]);
    drawGhosts();
    if (S.tab === 'centers' && !S.data.pipe) pipeLoad(true);
  }

  // 다른 지도의 위치를 작은 점으로(가장 아래 층, 클릭·마우스오버 없음)
  function ghostRows(ignoreOn) {
    if (!S.data) return [];
    if (S.tab === 'centers' && S.data.pipe && (ignoreOn || GHOST_ON.pipe)) return S.data.pipe.rows.filter(function (r) { return hasXY(r) && GHOST_PIPE.indexOf(r.status) >= 0; });
    if (S.tab === 'pipe' && S.data.centers && (ignoreOn || GHOST_ON.centers)) return S.data.centers.rows.filter(function (r) { return hasXY(r) && !r.demolished; });
    return [];
  }
  function drawGhosts() {
    var k = window.kakao && window.kakao.maps;
    (S.ghosts || []).forEach(function (o) { o.setMap(null); });
    S.ghosts = [];
    if (!k || !S.map) return;
    ghostRows().forEach(function (r) {
      var el = document.createElement('div');
      el.className = 'ghost ' + (r.kind === 'pipe' ? 'g-pipe' : 'g-center');
      var ov = new k.CustomOverlay({ position: new k.LatLng(r.lat, r.lng), content: el, xAnchor: 0.5, yAnchor: 0.5, zIndex: 1, clickable: false });
      ov.setMap(S.map);
      S.ghosts.push(ov);
    });
  }
  function ghostSec() {
    var isC = S.tab === 'centers', key = isC ? 'pipe' : 'centers', n = ghostRows(true).length;
    var ready = isC ? !!S.data.pipe : !!S.data.centers;
    return '<div class="p-sec"><p class="p-title">' + (isC ? '공급 파이프라인 함께 보기' : '기존 물류센터 함께 보기') + '</p>' +
      '<button class="opt' + (GHOST_ON[key] ? ' on' : '') + '" data-ghost="' + key + '"><span class="ck"></span><span class="sw gsw ' + (isC ? 'g-pipe' : 'g-center') + '"></span>' +
      '<span class="lbl">' + (isC ? '진행 중인 현장' : '물류센터 DB') + '</span><span class="n">' + (ready ? fmt(n) : '…') + '</span></button>' +
      '<p class="p-hint">' + (isC ? '공사중·준공 임박·최근 준공·미착공 위치만 작은 ◆로 표시합니다 (클릭 안 됨)' : '기존 센터 위치만 작은 점으로 표시합니다 (클릭 안 됨)') + '</p>' +
      '<button class="chip golink" data-goto="' + key + '">' + (isC ? '공급 파이프라인 지도로 →' : '물류센터 DB 지도로 →') + '</button></div>';
  }

  function resizeDots() {
    S.dots.forEach(function (d) { var sz = dotSize(d.r.area); d.el.style.width = d.el.style.height = sz + 'px'; });
    if (S.info) { if (S.info.cl && !S.info.r) openCluster(S.info.cl); else openInfo(S.info.r); }
  }

  // 마우스를 올리면 한 줄 요약(센터명, 준공연월, 면적, 상온/복합/저온, 특이사항)
  function yymm(s) { var d = String(s || '').replace(/[^0-9]/g, ''); return d.length >= 6 ? d.slice(2, 4) + '.' + d.slice(4, 6) : ''; }
  function hoverText(r) {
    var parts;
    if (r.kind === 'pipe') {
      parts = [r.name, r.status, r.due ? r.due.replace(/^20/, '') + ' 준공' + (r.status === '최근 준공' ? '' : '예정') : '', r.area ? (r.area / 10000).toFixed(1) + '만평' : '', r.sgg];
    } else if (r.kind === 'wh') {
      parts = [r.name, r.group !== WH_OTHERS ? r.group : '', pyLabel(r.area), r.cold ? '저온 ' + pyLabel(r.cold) : '상온', r.lic ? yymm(r.lic) + ' 등록' : ''];
    } else if (r.kind === 'centers') {
      var C = S.data.centers;
      parts = [r.name, yymm(r.done) ? yymm(r.done) + '준공' : '', r.area ? (r.area / 10000).toFixed(1) + '만평' : '', r.rep ? '최대층 ' + fmt(r.rep) + '평' : '', clean(g(C, r, '용도')), r.owner ? '소유 ' + r.owner : '', clean(g(C, r, '비고'))];
    } else {
      var D = S.data.deals;
      parts = [r.name, r.when, r.area ? (r.area / 10000).toFixed(1) + '만평' : '', clean(g(D, r, '상/저온')), has(g(D, r, '매매가(억원)')) ? g(D, r, '매매가(억원)') + '억' : '', clean(g(D, r, '비고'))];
    }
    var t = parts.filter(Boolean).join(', ');
    return t.length > 90 ? t.slice(0, 89) + '…' : t;
  }
  function showHover(rs) {
    hideHover();
    var r = rs[0];
    var cl0 = S.clusterOf[r.id];
    if (S.info && ((S.info.cl && S.info.cl === cl0) || (S.info.r && S.clusterOf[S.info.r.id] === cl0))) return;   // 이미 박스가 열린 원
    var k = window.kakao.maps;
    var wrap = document.createElement('div');
    wrap.className = 'hover-wrap';
    wrap.style.paddingBottom = (dotSize(r.area) / 2 + 6) + 'px';
    var box = document.createElement('div');
    box.className = 'hover' + (rs.length > 1 ? ' many' : '');
    if (rs.length > 1) {
      var head = document.createElement('div');
      head.className = 'hv-head';
      head.textContent = '같은 위치 ' + rs.length + '곳 · 클릭하면 골라 볼 수 있습니다';
      box.appendChild(head);
    }
    rs.forEach(function (x) {
      var line = document.createElement('div');
      line.className = 'hv-line';
      line.textContent = hoverText(x);
      box.appendChild(line);
    });
    wrap.appendChild(box);
    S.hover = new k.CustomOverlay({ position: new k.LatLng(r.lat, r.lng), content: wrap, xAnchor: 0.5, yAnchor: 1, zIndex: 99999 });
    S.hover.setMap(S.map);
    if (wrap.parentElement) wrap.parentElement.style.pointerEvents = 'none';   // 마우스를 가로채 깜빡이지 않도록
  }
  function hideHover() { if (S.hover) { S.hover.setMap(null); S.hover = null; } }

  function select(r, pan) {
    hideHover();
    S.sel[S.tab] = r;
    S.dots.forEach(function (d) { d.el.classList.toggle('sel', (d.rs || [d.r]).indexOf(r) >= 0); });
    if (hasXY(r)) {
      if (pan) S.map.panTo(new window.kakao.maps.LatLng(r.lat, r.lng));
      openInfo(r, !pan);   // 원을 직접 누른 경우만 박스가 잘리지 않게 지도 보정(목록·이동 버튼은 panTo로 가운데)
    } else {
      closeInfo();
    }
    renderDetail(r);
    markListRow(r);
  }

  function closeInfo() {
    if (S.info) { S.info.ov.setMap(null); S.info = null; }
  }

  // 박스 안에서 휠·터치 스크롤이 지도 확대·이동으로 넘어가지 않게 하고, 박스가 지도 밖으로 잘리면 지도를 옮겨 다 보이게
  function boxEvents(wrap) {
    ['wheel', 'mousewheel', 'DOMMouseScroll', 'touchstart', 'touchmove', 'touchend', 'dblclick'].forEach(function (t) {
      wrap.addEventListener(t, function (e) { e.stopPropagation(); }, { passive: true });
    });
  }
  // 사용자가 원을 직접 눌러 박스를 열 때만 부름(탭 전환·필터·확대축소로 다시 그릴 때는 지도를 움직이지 않음)
  // 박스가 아직 자리를 못 잡았거나(크기 0·지도 밖) 지도보다 크면 건드리지 않음 → 지도가 엉뚱하게 좌상단으로 튀던 문제(12/02)
  function fitBox(wrap) {
    setTimeout(function () {
      var box = wrap.querySelector('.ibox'), mapEl = $('map');
      if (!box || !mapEl || !S.map || !box.isConnected) return;
      var b = box.getBoundingClientRect(), m = mapEl.getBoundingClientRect(), dy = 0, dx = 0;
      if (!b.width || !b.height || !m.width || !m.height) return;
      if (b.bottom <= m.top || b.top >= m.bottom || b.right <= m.left || b.left >= m.right) return;   // 지도와 겹치지 않음 = 아직 배치 전
      if (b.height < m.height - 16 && b.top < m.top + 8) dy = b.top - (m.top + 8);
      if (b.width < m.width - 16) {
        if (b.left < m.left + 8) dx = b.left - (m.left + 8);
        else if (b.right > m.right - 8) dx = b.right - (m.right - 8);
      }
      dx = Math.max(-b.width, Math.min(b.width, dx)); dy = Math.max(-b.height, dy);
      if (Math.abs(dx) >= 2 || Math.abs(dy) >= 2) S.map.panBy(Math.round(dx), Math.round(dy));
    }, 60);
  }

  // 같은 위치에 여러 곳이 묶인 원을 클릭하면 목록 박스 → 하나를 고르면 그 센터 박스·세부 내용
  function openCluster(cl, fit) {
    hideHover();
    closeInfo();
    var k = window.kakao.maps, rep0 = cl.rep;
    var wrap = document.createElement('div');
    wrap.style.paddingBottom = (dotSize(rep0.area) / 2 + 10) + 'px';
    var h = '<div class="ibox"><button class="x" title="닫기">×</button><h3>같은 위치 ' + cl.rs.length + '곳</h3><div class="cl-list">';
    cl.rs.forEach(function (r, i) {
      h += '<button class="cl-item" data-i="' + i + '"><span class="sw" style="background:' + colorOf(r) + '"></span><span>' + esc(hoverText(r)) + '</span></button>';
    });
    wrap.innerHTML = h + '</div></div>';
    wrap.querySelector('.x').addEventListener('click', function (e) { e.stopPropagation(); closeInfo(); });
    wrap.querySelectorAll('.cl-item').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); select(cl.rs[Number(b.getAttribute('data-i'))], false); });
    });
    wrap.addEventListener('mousedown', function (e) { e.stopPropagation(); });
    boxEvents(wrap);
    var ov = new k.CustomOverlay({ position: new k.LatLng(rep0.lat, rep0.lng), content: wrap, xAnchor: 0.5, yAnchor: 1, zIndex: 100000, clickable: true });
    ov.setMap(S.map);
    S.info = { ov: ov, r: null, cl: cl };
    if (fit) fitBox(wrap);
  }

  function openInfo(r, fit) {
    closeInfo();
    var k = window.kakao.maps;
    var cl = (S.clusterOf || {})[r.id], anchor = cl ? cl.rep : r;
    var wrap = document.createElement('div');
    wrap.style.paddingBottom = (dotSize(anchor.area) / 2 + 10) + 'px';
    wrap.innerHTML = '<div class="ibox">' + infoHtml(r) + '</div>';
    wrap.querySelector('.x').addEventListener('click', function (e) { e.stopPropagation(); closeInfo(); });
    wrap.querySelector('.go').addEventListener('click', function (e) { e.stopPropagation(); $('detail').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    wrap.addEventListener('mousedown', function (e) { e.stopPropagation(); });
    if (cl && cl.rs.length > 1) {   // 묶인 원에서 고른 경우: 목록으로 돌아가기
      var back = document.createElement('button');
      back.className = 'go back';
      back.textContent = '← 같은 위치 ' + cl.rs.length + '곳 목록';
      back.addEventListener('click', function (e) { e.stopPropagation(); openCluster(cl, true); });
      wrap.querySelector('.ibox').appendChild(back);
    }
    boxEvents(wrap);
    var ov = new k.CustomOverlay({ position: new k.LatLng(anchor.lat, anchor.lng), content: wrap, xAnchor: 0.5, yAnchor: 1, zIndex: 100000, clickable: true });
    ov.setMap(S.map);
    S.info = { ov: ov, r: r };
    if (fit) fitBox(wrap);
  }

  function row(label, val) { return has(val) ? '<tr><td>' + esc(label) + '</td><td>' + esc(val) + '</td></tr>' : ''; }

  function infoHtml(r) {
    if (r.kind === 'wh') return whInfo(r);
    if (r.kind === 'pipe') return pipeInfo(r);
    var h = '<button class="x" title="닫기">×</button><h3>' + esc(r.name) + '</h3>';
    if (r.kind === 'centers') {
      var C = S.data.centers;
      h += '<div class="tags"><span class="pill" style="color:' + colorOf(r) + '">' + esc(stripNo(r.region)) + '</span>' + (has(g(C, r, '용도')) ? '<span class="tag">' + esc(g(C, r, '용도')) + '</span>' : '') + (r.demolished ? '<span class="tag">멸실</span>' : '') + '</div><table>';
      h += row('연면적', fmt(r.area) + '평');
      h += row('현 소유자', r.owner);
      h += row('준공', ymd(r.done));
      var price = clean(g(C, r, '거래가격(억원)'));
      if (price) h += row('최근 거래', [clean(g(C, r, '최근 거래시점')), price + '억', clean(g(C, r, '평단가')) && g(C, r, '평단가') !== '0' ? '@' + g(C, r, '평단가') + '만' : '', clean(g(C, r, 'Cap.'))].filter(Boolean).join(' · '));
      h += row('비고', clean(g(C, r, '비고')));
      h += '</table>';
    } else {
      var D = S.data.deals;
      h += '<div class="tags"><span class="pill" style="color:' + colorOf(r) + '">' + esc(r.grade) + '</span><span class="tag">' + esc(r.type) + '</span>' + (has(g(D, r, '거래유형')) ? '<span class="tag">' + esc(g(D, r, '거래유형')) + '</span>' : '') + '</div><table>';
      h += row('거래시기', r.when);
      h += row('연면적', r.area ? fmt(r.area) + '평' : '');
      h += row('매매가', has(g(D, r, '매매가(억원)')) ? g(D, r, '매매가(억원)') + '억' + (has(g(D, r, '평단가(만원)')) ? ' (@' + g(D, r, '평단가(만원)') + '만)' : '') : '');
      h += row('Cap', clean(g(D, r, 'Cap.rate')));
      h += row('매도→매수', [clean(g(D, r, '매도자')), clean(g(D, r, '매수자'))].filter(Boolean).join(' → '));
      h += row('임차인', clean(g(D, r, '주요 임차인')));
      h += '</table>';
    }
    return h + '<button class="go">세부 내용 보기 ↓</button>';
  }

  /* ---------------- 필터 ---------------- */
  // skip: 이 범주 필터는 무시(패널 개수 계산용)
  function passes(r, f, q, skip) {
    if (f.min != null && f.min !== '' && r.area < f.min) return false;
    if (f.max != null && f.max !== '' && r.area > f.max) return false;
    if (q && !qMatch(r.text, q)) return false;
    if (r.kind === 'pipe') {
      if (skip !== 'statuses' && !f.statuses[r.status]) return false;
      if (skip !== 'regions' && !f.regions[r.region]) return false;
      if (skip !== 'years' && !f.years[r.dueYear]) return false;
    } else if (r.kind === 'wh') {
      if (skip !== 'groups' && !f.groups[r.group]) return false;
      if (skip !== 'regions' && !f.regions[r.region]) return false;
    } else if (r.kind === 'centers') {
      if (r.demolished) return false;
      if (skip !== 'regions' && !f.regions[r.region]) return false;
      if (skip !== 'lp' && f.lp && !r.lp) return false;
    } else {
      if (skip !== 'grades' && !f.grades[r.grade]) return false;
      if (skip !== 'years' && !f.years[r.year]) return false;
      if (skip !== 'types' && !f.types[r.type]) return false;
    }
    return true;
  }

  // 검색: 띄어쓰기로 나눈 낱말이 모두 들어 있으면 일치('번지'·'산' 앞뒤 공백 무시) — 예: '신동 705', '705-1번지', '화성 신동'
  function qTokens(q) { return String(q || '').toLowerCase().replace(/번지/g, ' ').split(/\s+/).filter(Boolean); }
  function qMatch(text, q) { var ts = qTokens(q); for (var i = 0; i < ts.length; i++) if (text.indexOf(ts[i]) < 0) return false; return true; }

  function filtered(skip) {
    if (!S.data) return [];
    var f = S.f[S.tab];
    var q = (f.q || '').trim().toLowerCase();
    return S.data[S.tab].rows.filter(function (r) { return passes(r, f, q, skip); });
  }

  function areaLabel(v) { return !v ? '전체' : (v % 10000 === 0 ? (v / 10000) + '만평↑' : (v / 1000) + '천평↑'); }

  function renderFilters() {
    var f = S.f[S.tab], h = '';
    h += '<div class="fgroup"><span class="flabel">연면적</span><div class="seg" id="areaSeg">';
    AREA_CHIPS[S.tab].forEach(function (v) {
      var on = (f.min || 0) === v && (f.max == null || f.max === '');
      h += '<button class="' + (on ? 'on' : '') + '" data-min="' + v + '">' + areaLabel(v) + '</button>';
    });
    h += '</div><input class="num" id="fmin" type="number" placeholder="최소(평)" value="' + (f.min != null && f.min !== '' ? f.min : '') + '">';
    h += '<span class="muted">~</span><input class="num" id="fmax" type="number" placeholder="최대(평)" value="' + (f.max != null && f.max !== '' ? f.max : '') + '"></div>';
    h += '<div class="fgroup"><span class="sbox"><input class="search" id="fq" placeholder="' + (S.tab === 'centers' ? '건물명 · 소유자 · 주소 · 지역 검색' : S.tab === 'wh' ? '사업장명 · 업체 · 주소 · 지역 검색' : S.tab === 'pipe' ? '건물명 · 주소 · 지역 · 메모 검색' : '프로젝트 · 주소 · 매도/매수자 · 지역 검색') + '" value="' + esc(f.q) + '"><button class="sclr" id="fclr" type="button" title="검색 지우기 · 지도 원래대로" aria-label="검색 지우기"' + (f.q ? '' : ' hidden') + '>×</button></span><button class="sgo" id="fgo" type="button" title="검색어 위치로 지도 이동 (Enter)">이동</button></div>';
    h += '<div class="count" id="count"></div>';
    var el = $('filters');
    el.innerHTML = h;

    el.querySelectorAll('[data-min]').forEach(function (b) {
      b.addEventListener('click', function () { f.min = Number(b.getAttribute('data-min')) || null; f.max = null; renderFilters(); draw(); });
    });
    var onNum = function () {
      var a = $('fmin').value, b = $('fmax').value;
      f.min = a === '' ? null : Number(a); f.max = b === '' ? null : Number(b);
      el.querySelectorAll('[data-min]').forEach(function (c) { c.classList.toggle('on', (f.min || 0) === Number(c.getAttribute('data-min')) && f.max == null); });
      draw();
    };
    $('fmin').addEventListener('change', onNum); $('fmax').addEventListener('change', onNum);
    var timer = null;
    $('fq').addEventListener('input', function () {
      clearTimeout(timer);
      var empty = !$('fq').value.trim();
      $('fclr').hidden = !$('fq').value;
      if (empty) clearSearchPin();
      timer = setTimeout(function () { f.q = $('fq').value; draw(); }, 250);
    });
    // × : 검색어·핀·경계를 지우고 모든 원을 다시 표시, 지도는 지금 위치 그대로 (12/11 사용자 요청)
    $('fclr').addEventListener('click', function () {
      clearTimeout(timer);
      $('fq').value = ''; $('fclr').hidden = true;
      S.searchSeq = (S.searchSeq || 0) + 1;   // 진행 중인 지역 조회 결과는 버림
      clearSearchPin();
      var sm = $('smsg'); if (sm) sm.style.display = 'none';
      f.q = ''; draw();
      $('fq').focus();
    });
    $('fq').addEventListener('keydown', function (e) { if (e.key === 'Escape' && $('fq').value) { e.preventDefault(); $('fclr').click(); } });
    $('fq').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); searchGo(); } });
    $('fgo').addEventListener('click', function () { clearTimeout(timer); searchGo(); });
  }

  // 검색한 곳으로 지도 이동: 맞는 원이 있으면 그 원들로, 없으면 주소(지번·도로명)나 장소 이름으로 위치를 찾아 이동
  function searchGo() {
    var q = ($('fq').value || '').trim(), k = window.kakao && window.kakao.maps;
    clearSearchPin();
    if (!q || !k || !S.map) return;
    var seq = S.searchSeq = (S.searchSeq || 0) + 1;
    findRegions(q, function (regs) { if (seq === S.searchSeq) searchGo2(q, k, regs); });
  }
  function searchGo2(q, k, regs) {
    var f = S.f[S.tab];
    if (f.q !== q) { f.q = q; draw(); }
    var hits = filtered().filter(hasXY), note = '';
    if (!hits.length && ((f.min != null && f.min !== '') || (f.max != null && f.max !== ''))) {
      // 연면적 조건 때문에 숨은 곳이 있으면 그 위치로 이동하고 알려 줌
      var f2 = Object.assign({}, f, { min: null, max: null }), lq = q.toLowerCase();
      hits = S.data[S.tab].rows.filter(function (r) { return hasXY(r) && passes(r, f2, lq); });
      if (hits.length) note = ' — 연면적 조건에 걸려 숨겨진 곳입니다(연면적 \'전체\'를 누르면 보입니다)';
    }
    if (hits.length && regs.length > 1) {   // 같은 이름 지역이 여러 곳이면 찾은 원이 들어 있는 곳만
      var nearBy = function (m) { return regs.filter(function (g) { return hits.some(function (r) { return r.lng >= g.b[0] - m && r.lng <= g.b[2] + m && r.lat >= g.b[1] - m && r.lat <= g.b[3] + m; }); }); };
      var near = nearBy(0);
      if (!near.length) near = nearBy(0.1);   // 약 10km 안
      if (near.length) regs = near;
    }
    var rnote = regs.length ? ' · ' + regLabel(regs) + ' 경계 표시' : '';
    if (regs.length) drawRegions(regs);
    if (hits.length) {
      if (hits.length === 1 && !regs.length) { S.map.setLevel(Math.min(S.map.getLevel(), 5)); S.map.setCenter(new k.LatLng(hits[0].lat, hits[0].lng)); }
      else {
        var b = new k.LatLngBounds();
        hits.forEach(function (r) { b.extend(new k.LatLng(r.lat, r.lng)); });
        regs.forEach(function (g) { regExtend(b, g); });
        S.map.setBounds(b, 40, 40, 40, 40);
      }
      searchMsg(fmt(hits.length) + (S.tab === 'deals' || S.tab === 'pipe' ? '건' : '곳') + '으로 이동했습니다' + note + rnote);
      return;
    }
    if (regs.length) {
      var b2 = new k.LatLngBounds();
      regs.forEach(function (g) { regExtend(b2, g); });
      S.map.setBounds(b2, 30, 30, 30, 30);
      searchMsg('맞는 ' + (S.tab === 'deals' || S.tab === 'pipe' ? '항목은' : '센터는') + ' 없고, ' + regLabel(regs) + ' 경계를 표시했습니다');
      return;
    }
    if (!k.services) { searchMsg('맞는 항목이 없습니다'); return; }
    var addr = q.replace(/번지/g, '').trim();
    var go = function (lat, lng, label) {
      S.map.setLevel(4); S.map.setCenter(new k.LatLng(lat, lng));
      var el = document.createElement('div');
      el.className = 'spin';
      el.innerHTML = '<span>' + esc(label) + '</span>';
      S.searchPin = new k.CustomOverlay({ position: new k.LatLng(lat, lng), content: el, xAnchor: 0.5, yAnchor: 1, zIndex: 99999, clickable: false });
      S.searchPin.setMap(S.map);
      searchMsg('맞는 ' + (S.tab === 'deals' || S.tab === 'pipe' ? '항목은' : '센터는') + ' 없고, 검색한 위치로 이동했습니다');
    };
    var gc = new k.services.Geocoder(), OK = k.services.Status.OK;
    // 주소처럼 보이면(동·리·로·길 + 숫자) 장소 검색으로 엉뚱한 곳에 가지 않도록, 번지를 못 찾으면 동·리 중심으로 이동
    var looksAddr = /\d/.test(addr) && /(동|리|읍|면|로|길|가)(\s|\d|$)/.test(addr);
    var places = function () {
      new k.services.Places().keywordSearch(q, function (res2, st2) {
        if (st2 === OK && res2.length) { var p = res2[0]; go(+p.y, +p.x, p.place_name || q); return; }
        searchMsg('맞는 항목도, 찾을 수 있는 주소·장소도 없습니다');
      });
    };
    gc.addressSearch(addr, function (res, st) {
      if (st === OK && res.length) { var a = res[0]; go(+a.y, +a.x, a.address_name || addr); return; }
      if (!looksAddr) { places(); return; }
      var area = addr.replace(/\s*산?\s*\d+(-\d+)?\s*$/, '').trim();
      if (!area || area === addr) { places(); return; }
      gc.addressSearch(area, function (res3, st3) {
        if (st3 === OK && res3.length) { var a3 = res3[0]; go(+a3.y, +a3.x, (a3.address_name || area) + ' (번지를 찾지 못해 동·리 중심)'); return; }
        searchMsg('맞는 항목도, 찾을 수 있는 주소도 없습니다');
      });
    });
  }
  function clearSearchPin() { if (S.searchPin) { S.searchPin.setMap(null); S.searchPin = null; } clearRegions(); }

  /* ---------------- 행정구역 경계(검색) ----------------
     geo/index.json: [코드, 이름, 시군구코드, 시도코드, [서,남,동,북]] — 시도(2자리)·시군구(5)·행정동(10)
     경계 원자료: 통계청 행정동 경계(vuski/admdongkor ver20261001)를 단순화. 시도별 파일을 필요할 때만 받음
     읍·면·행정동까지만 있음(법정동·리는 없음) → 이름이 안 맞으면 기존 주소 검색으로 넘어감 */
  var GEO = { idx: null, files: {}, wait: null };
  var SIDO_ALIAS = { '충남': '충청남도', '충북': '충청북도', '경남': '경상남도', '경북': '경상북도', '전남': '전남광주통합특별시' };
  function geoGet(path, cb) {
    if (GEO.files[path]) { if (GEO.files[path].data) cb(GEO.files[path].data); else GEO.files[path].cbs.push(cb); return; }
    var e = GEO.files[path] = { data: null, cbs: [cb] };
    fetch('geo/' + path).then(function (r) { return r.json(); }).then(function (d) { e.data = d; e.cbs.forEach(function (f) { f(d); }); e.cbs = []; })
      .catch(function () { delete GEO.files[path]; e.cbs.forEach(function (f) { f(null); }); });
  }
  function coreName(n) { return String(n || '').replace(/(통합특별시|특별자치도|특별자치시|특별시|광역시|도|시|군|구|읍|면|동|가)$/, ''); }
  function tokHit(t, names) {
    var ct = coreName(t), suf = ct !== t;   // '강남구'처럼 구·동 등을 붙여 쓰면 같은 종류만(강남동 X)
    return names.some(function (n) {
      if (n === t) return true;
      if (suf) return false;
      var cn = coreName(n);
      if (ct.length >= 2 && cn === ct) return true;
      return ct.length >= 2 && /동$/.test(n) && cn.replace(/\d+(\.\d+)?$/, '') === ct;   // '청라' → 청라1동·청라2동…
    });
  }
  function findRegions(q, cb) {
    var toks = qTokens(q).map(function (t) { return SIDO_ALIAS[t] || t; });
    if (!toks.length || toks.some(function (t) { return /^\d/.test(t); })) { cb([]); return; }
    geoGet('index.json', function (d) {
      if (!d || !d.r) { cb([]); return; }
      if (!GEO.idx) {
        var by = {};
        d.r.forEach(function (x) { by[x[0]] = x; });
        GEO.idx = { rows: d.r, by: by };
      }
      var by = GEO.idx.by, best = [], bestLv = 0;
      GEO.idx.rows.forEach(function (x) {
        var lv = x[0].length === 10 ? 3 : x[0].length === 5 ? 2 : 1;
        if (lv < bestLv) return;
        var own = lv === 2 ? x[1].split(' ').concat([x[1].replace(/\s/g, '')]) : [x[1]];
        var anc = [];
        if (lv === 3 && by[x[2]]) anc = anc.concat(by[x[2]][1].split(' '));
        if (lv >= 2 && by[x[3]]) anc.push(by[x[3]][1]);
        var hitOwn = false;
        for (var i = 0; i < toks.length; i++) {
          var t = toks[i].toLowerCase();
          if (tokHit(t, own)) hitOwn = true;
          else if (!tokHit(t, anc)) return;
        }
        if (!hitOwn) return;
        if (lv > bestLv) { bestLv = lv; best = []; }
        best.push({ code: x[0], name: x[1], lv: lv, sido: lv === 1 ? x[0] : x[3], b: x[4],
          full: lv === 3 ? (by[x[2]] ? by[x[2]][1] + ' ' : '') + x[1] : lv === 2 ? (by[x[3]] ? by[x[3]][1] + ' ' : '') + x[1] : x[1] });
      });
      if (!best.length || best.length > 12) { cb([]); return; }
      var need = {}, left;
      best.forEach(function (g) { need[g.lv === 1 ? 'sido.json' : (g.lv === 2 ? 'sgg_' : 'emd_') + g.sido + '.json'] = 1; });
      left = Object.keys(need).length;
      Object.keys(need).forEach(function (fn) {
        geoGet(fn, function (gd) {
          best.forEach(function (g) {
            var gfn = g.lv === 1 ? 'sido.json' : (g.lv === 2 ? 'sgg_' : 'emd_') + g.sido + '.json';
            if (gfn === fn) g.geom = gd && gd[g.code];
          });
          if (--left === 0) cb(best.filter(function (g) { return g.geom; }));
        });
      });
    });
  }
  function regLabel(regs) {
    var n = regs.map(function (g) { return g.lv === 3 ? g.name : g.name.split(' ').pop(); });
    return '「' + (n.length > 3 ? n.slice(0, 3).join('·') + ' 외 ' + (n.length - 3) + '곳' : n.join('·')) + '」';
  }
  function regExtend(b, g) { var k = window.kakao.maps; b.extend(new k.LatLng(g.b[1], g.b[0])); b.extend(new k.LatLng(g.b[3], g.b[2])); }
  function drawRegions(regs) {
    var k = window.kakao.maps;
    clearRegions();
    S.regionShapes = [];
    regs.forEach(function (g) {
      g.geom.forEach(function (poly) {
        var path = poly.map(function (ring) { return ring.map(function (c) { return new k.LatLng(c[1], c[0]); }); });
        var pg = new k.Polygon({ path: path, strokeWeight: 2.5, strokeColor: '#e8590c', strokeOpacity: 0.95, strokeStyle: 'solid', fillColor: '#e8590c', fillOpacity: 0.06, zIndex: 1 });
        pg.setMap(S.map);
        k.event.addListener(pg, 'rightclick', function (e) { if (S.mode === 'measure') measureEnd(); else showAddrAt(e.latLng); });
        k.event.addListener(pg, 'click', function (e) { if (S.mode === 'measure') measureClick(e.latLng); else if (S.mode === 'rv') openRoadviewAt(e.latLng); else { closeInfo(); closeAddr(); } });
        k.event.addListener(pg, 'mousemove', function (e) { if (S.mode === 'measure') measureMove(e.latLng); });
        S.regionShapes.push(pg);
      });
      var el = document.createElement('div');
      el.className = 'rglabel';
      el.textContent = g.full;
      var lab = new k.CustomOverlay({ position: new k.LatLng(g.b[3], (g.b[0] + g.b[2]) / 2), content: el, xAnchor: 0.5, yAnchor: 0, zIndex: 2, clickable: false });
      lab.setMap(S.map);
      S.regionShapes.push(lab);
    });
  }
  function clearRegions() { (S.regionShapes || []).forEach(function (s) { s.setMap(null); }); S.regionShapes = []; }

  /* ---------------- 지도 도구: 지적편집도 · 거리재기 · 로드뷰 ----------------
     지도 오른쪽 위(일반/위성 아래) 세로 버튼. 거리재기·로드뷰는 '모드'(S.mode)라 켜져 있는 동안 원 클릭은 막힘 */
  function initMapTools(k) {
    var box = document.createElement('div');
    box.className = 'maptools2';
    box.innerHTML = '<button type="button" data-tool="dist" title="지적편집도(용도지역) 겹쳐 보기">지적도</button>' +
      '<button type="button" data-tool="measure" title="직선 거리 재기">거리</button>' +
      '<button type="button" data-tool="rv" title="로드뷰(파란 선 위를 누르면 열림)">로드뷰</button>';
    document.querySelector('.mapwrap').appendChild(box);
    // 지도 범위 바로가기(수도권·영남권·전국) — 일반/위성 왼쪽
    var vs = document.createElement('div');
    vs.className = 'seg maptype viewseg'; vs.setAttribute('role', 'group'); vs.setAttribute('aria-label', '지도 범위');
    vs.innerHTML = '<button type="button" data-v="cap">수도권</button><button type="button" data-v="yn">영남권</button><button type="button" data-v="kr">전국</button>';
    var mt = document.querySelector('.maptools');
    if (mt) mt.insertBefore(vs, mt.firstChild);
    vs.querySelectorAll('[data-v]').forEach(function (b) { b.addEventListener('click', function () { goView(b.getAttribute('data-v')); }); });
    var bar = document.createElement('div');
    bar.className = 'modebar'; bar.id = 'modebar';
    document.querySelector('.mapwrap').appendChild(bar);
    box.querySelector('[data-tool="dist"]').addEventListener('click', function () { setDistrict(!S.district, true); });
    box.querySelector('[data-tool="measure"]').addEventListener('click', function () { setMode(S.mode === 'measure' ? null : 'measure'); });
    box.querySelector('[data-tool="rv"]').addEventListener('click', function () { setMode(S.mode === 'rv' ? null : 'rv'); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && S.mode) { if ($('rvPane') && !$('rvPane').hidden) closeRoadview(); else setMode(null); } });
    if (loadStore('lmap_dist') === '1') setDistrict(true, false);
  }
  function goView(v) {
    var k = window.kakao.maps;
    if (v === 'kr') { S.map.setLevel(13); S.map.setCenter(new k.LatLng(36.3, 127.8)); return; }
    if (v === 'yn') { S.map.setLevel(11); S.map.setCenter(new k.LatLng(35.6, 128.75)); return; }   // 부산·울산·경남 동부 ~ 대구·구미·포항
    S.map.setLevel(10); S.map.setCenter(new k.LatLng(37.33, 127.22));
  }
  function toolBtn(t, on) { var b = document.querySelector('.maptools2 [data-tool="' + t + '"]'); if (b) b.classList.toggle('on', !!on); }
  function setDistrict(on, say) {
    var k = window.kakao.maps;
    if (on === !!S.district) return;
    S.district = on;
    if (on) S.map.addOverlayMapTypeId(k.MapTypeId.USE_DISTRICT); else S.map.removeOverlayMapTypeId(k.MapTypeId.USE_DISTRICT);
    toolBtn('dist', on);
    store('lmap_dist', on ? '1' : null);
    if (say) searchMsg(on ? '지적편집도(용도지역)를 겹쳐 보여 줍니다 — 확대할수록 잘 보입니다' : '지적편집도를 껐습니다');
  }
  function setMode(m) {
    var k = window.kakao.maps, prev = S.mode;
    if (prev === 'measure') measureClear();
    if (prev === 'rv') { S.map.removeOverlayMapTypeId(k.MapTypeId.ROADVIEW); closeRoadview(); }
    S.mode = m || null;
    toolBtn('measure', m === 'measure'); toolBtn('rv', m === 'rv');
    document.querySelector('.mapwrap').classList.toggle('in-mode', !!S.mode);
    if (S.map.setCursor) S.map.setCursor(m === 'measure' ? 'crosshair' : m === 'rv' ? 'pointer' : '');
    closeAddr(); hideHover();
    if (m === 'rv') S.map.addOverlayMapTypeId(k.MapTypeId.ROADVIEW);
    modeBar();
  }
  function modeBar(extra) {
    var bar = $('modebar');
    if (!bar) return;
    if (!S.mode) { bar.style.display = 'none'; bar.innerHTML = ''; return; }
    var h = S.mode === 'measure'
      ? '<span>거리재기 · 지도를 눌러 지점 추가, 우클릭이나 [완료]로 끝내기</span>' + (extra || '') + '<button type="button" data-mb="end">완료</button><button type="button" data-mb="clear">지우기</button><button type="button" data-mb="off">끝내기</button>'
      : '<span>로드뷰 · 파란 선 위를 누르세요</span><button type="button" data-mb="off">끝내기</button>';
    bar.innerHTML = h; bar.style.display = 'flex';
    var on = function (n, f) { var b = bar.querySelector('[data-mb="' + n + '"]'); if (b) b.addEventListener('click', function (e) { e.stopPropagation(); f(); }); };
    on('end', measureEnd); on('clear', function () { measureClear(); modeBar(); }); on('off', function () { setMode(null); });
  }

  // 거리재기 — 클릭한 지점을 이은 직선거리(구간별·누적). 우클릭/완료로 끝내고, 다시 누르면 새로 시작
  function fmtDist(m) { return m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 1 : 2) + 'km' : Math.round(m) + 'm'; }
  function measureClear() {
    var M = S.meas;
    if (!M) return;
    [M.line, M.moving, M.tip].concat(M.ovs).forEach(function (o) { if (o) o.setMap(null); });
    S.meas = null;
  }
  function measureLabel(pos, html, cls) {
    var k = window.kakao.maps, el = document.createElement('div');
    el.className = 'mlabel' + (cls ? ' ' + cls : ''); el.innerHTML = html;
    var o = new k.CustomOverlay({ position: pos, content: el, xAnchor: 0, yAnchor: 0, zIndex: 200001, clickable: false });
    o.setMap(S.map);
    return o;
  }
  function measureClick(ll) {
    var k = window.kakao.maps;
    if (S.meas && S.meas.done) measureClear();
    if (!S.meas) {
      S.meas = { pts: [], ovs: [], line: new k.Polyline({ path: [], strokeWeight: 3, strokeColor: '#d6336c', strokeOpacity: 1, strokeStyle: 'solid', zIndex: 3 }), moving: null, tip: null, done: false };
      S.meas.line.setMap(S.map);
    }
    var M = S.meas;
    if (M.tip) { M.tip.setMap(null); M.tip = null; }
    if (M.moving) { M.moving.setMap(null); M.moving = null; }
    M.pts.push(ll);
    M.line.setPath(M.pts);
    var dot = document.createElement('div'); dot.className = 'mdot';
    var dov = new k.CustomOverlay({ position: ll, content: dot, xAnchor: 0.5, yAnchor: 0.5, zIndex: 200000, clickable: false });
    dov.setMap(S.map); M.ovs.push(dov);
    if (M.pts.length > 1) M.ovs.push(measureLabel(ll, fmtDist(M.line.getLength())));
    modeBar(M.pts.length > 1 ? '<b class="mtotal">' + fmtDist(M.line.getLength()) + '</b>' : '');
  }
  function measureMove(ll) {
    var M = S.meas, k = window.kakao.maps;
    if (!M || M.done || !M.pts.length) return;
    var last = M.pts[M.pts.length - 1];
    if (!M.moving) { M.moving = new k.Polyline({ path: [last, ll], strokeWeight: 3, strokeColor: '#d6336c', strokeOpacity: 0.5, strokeStyle: 'dash', zIndex: 3 }); M.moving.setMap(S.map); }
    else M.moving.setPath([last, ll]);
    var tot = M.line.getLength() + M.moving.getLength();
    if (M.tip) M.tip.setMap(null);
    M.tip = measureLabel(ll, '총 ' + fmtDist(tot), 'mtip');
  }
  function measureEnd() {
    var M = S.meas;
    if (!M || M.done) return;
    if (M.moving) { M.moving.setMap(null); M.moving = null; }
    if (M.tip) { M.tip.setMap(null); M.tip = null; }
    if (M.pts.length < 2) { measureClear(); modeBar(); return; }
    M.done = true;
    var last = M.pts[M.pts.length - 1];
    M.ovs.push(measureLabel(last, '총 직선거리 <b>' + fmtDist(M.line.getLength()) + '</b>', 'mfinal'));
    modeBar('<b class="mtotal">' + fmtDist(M.line.getLength()) + '</b>');
  }

  // 로드뷰 — 누른 곳에서 가까운(기본 50m) 로드뷰를 지도 위에 크게 엶
  function openRoadviewAt(ll, radius) {
    var k = window.kakao.maps;
    if (!k.RoadviewClient) return;
    S.rvc = S.rvc || new k.RoadviewClient();
    S.rvc.getNearestPanoId(ll, radius || 50, function (panoId) {
      if (!panoId) { searchMsg('이 근처(' + (radius || 50) + 'm 안)에는 로드뷰가 없습니다' + (S.mode === 'rv' ? ' — 파란 선 위를 눌러 보세요' : '')); return; }
      var pane = $('rvPane');
      if (!pane) {
        pane = document.createElement('div');
        pane.id = 'rvPane'; pane.className = 'rvpane';
        pane.innerHTML = '<div class="rvhead"><span>로드뷰</span><button type="button" id="rvClose">지도로 돌아가기 ✕</button></div><div class="rvbody" id="rvBody"></div>';
        document.querySelector('.mapwrap').appendChild(pane);
        $('rvClose').addEventListener('click', closeRoadview);
      }
      pane.hidden = false;
      if (!S.rv) S.rv = new k.Roadview($('rvBody'));
      S.rv.setPanoId(panoId, ll);
      setTimeout(function () { S.rv.relayout(); }, 50);
    });
  }
  function closeRoadview() { var p = $('rvPane'); if (p) p.hidden = true; }

  /* ---------------- 우클릭(모바일은 길게 누르기) → 그 위치 주소 ---------------- */
  function closeAddr() { if (S.addrPop) { S.addrPop.setMap(null); S.addrPop = null; } }
  function showAddrAt(ll) {
    var k = window.kakao && window.kakao.maps;
    if (!k || !k.services || !ll) return;
    closeAddr(); hideHover();
    var lat = ll.getLat(), lng = ll.getLng();
    var el = document.createElement('div');
    el.className = 'addrpop';
    el.innerHTML = '<button type="button" class="ap-x" aria-label="닫기">×</button><div class="ap-body"><div class="ap-row muted">주소 확인 중…</div></div><div class="ap-act"></div>';
    S.addrPop = new k.CustomOverlay({ position: ll, content: el, xAnchor: 0.5, yAnchor: 1, zIndex: 100000, clickable: true });
    S.addrPop._el = el;
    S.addrPop.setMap(S.map);
    el.querySelector('.ap-x').addEventListener('click', function (e) { e.stopPropagation(); closeAddr(); });
    var gc = new k.services.Geocoder(), OK = k.services.Status.OK, out = { jibun: '', road: '', hname: '', hcode: '' }, left = 2;
    var done = function () {
      if (--left > 0 || !S.addrPop || S.addrPop._el !== el) return;
      var rows = '';
      if (out.jibun) rows += '<div class="ap-row"><em>지번</em><b>' + esc(out.jibun) + '</b></div>';
      if (out.road) rows += '<div class="ap-row"><em>도로명</em>' + esc(out.road) + '</div>';
      if (!rows) rows = '<div class="ap-row muted">이 위치의 주소를 찾지 못했습니다</div>';
      rows += '<div class="ap-row ap-sm"><em>' + (out.hname ? '행정동' : '좌표') + '</em>' + (out.hname ? esc(out.hname) + ' · ' : '') + lat.toFixed(5) + ', ' + lng.toFixed(5) + '</div>';
      el.querySelector('.ap-body').innerHTML = rows;
      var act = el.querySelector('.ap-act');
      act.innerHTML = (out.jibun || out.road ? '<button type="button" data-ap="copy">주소 복사</button>' : '') + (out.hcode ? '<button type="button" data-ap="bnd">행정동 경계</button>' : '') + '<button type="button" data-ap="rv">로드뷰</button>';
      act.querySelector('[data-ap="rv"]').addEventListener('click', function (e) { e.stopPropagation(); closeAddr(); openRoadviewAt(ll, 100); });
      var cp = act.querySelector('[data-ap="copy"]');
      if (cp) cp.addEventListener('click', function (e) {
        e.stopPropagation();
        var t = [out.jibun, out.road].filter(Boolean).join('\n');
        var ok = function () { cp.textContent = '복사됨'; setTimeout(function () { cp.textContent = '주소 복사'; }, 1500); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(ok, function () { cp.textContent = '복사 실패'; });
        else { var ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); ok(); } catch (er) { } ta.remove(); }
      });
      var bd = act.querySelector('[data-ap="bnd"]');
      if (bd) bd.addEventListener('click', function (e) {
        e.stopPropagation();
        showRegionByCode(out.hcode, out.hname);
      });
    };
    gc.coord2Address(lng, lat, function (res, st) {
      if (st === OK && res && res[0]) {
        out.jibun = res[0].address ? res[0].address.address_name : '';
        out.road = res[0].road_address ? res[0].road_address.address_name : '';
      }
      done();
    });
    gc.coord2RegionCode(lng, lat, function (res, st) {
      if (st === OK && res) res.forEach(function (r) { if (r.region_type === 'H') { out.hcode = r.code; out.hname = [r.region_2depth_name, r.region_3depth_name].filter(Boolean).join(' '); } });
      done();
    });
  }
  // 행정동 코드(10자리)로 경계 표시(우클릭 창의 '행정동 경계')
  function showRegionByCode(code, label) {
    geoGet('index.json', function (d) {
      if (!d || !d.r) return;
      var x = null;
      d.r.forEach(function (r) { if (r[0] === code) x = r; });
      if (!x) { searchMsg('이 행정동의 경계 자료가 없습니다'); return; }
      geoGet('emd_' + x[3] + '.json', function (gd) {
        var geom = gd && gd[code];
        if (!geom) { searchMsg('이 행정동의 경계 자료가 없습니다'); return; }
        drawRegions([{ code: code, name: x[1], lv: 3, sido: x[3], b: x[4], geom: geom, full: label || x[1] }]);
        searchMsg('「' + (label || x[1]) + '」 경계를 표시했습니다');
      });
    });
  }
  function searchMsg(t) {
    var el = $('smsg');
    if (!el) { el = document.createElement('div'); el.id = 'smsg'; el.className = 'smsg'; document.querySelector('.mapwrap').appendChild(el); }
    el.textContent = t; el.style.display = 'block';
    clearTimeout(S.smsgT); S.smsgT = setTimeout(function () { el.style.display = 'none'; }, 5000);
  }

  // 지도 오른쪽 패널: 표시 항목(권역/평가/거래시기/구분) + 원 크기 범례
  function renderPanel() {
    if (S.tab === 'wh') return whPanel();
    var f = S.f[S.tab], h = '';
    var P = S.data.pipe;
    var countBy = function (skip, key) {
      var m = {};
      filtered(skip).forEach(function (r) { m[r[key]] = (m[r[key]] || 0) + 1; });
      return m;
    };
    var opts = function (group, keys, colors, counts, label) {
      var s = '';
      keys.forEach(function (k) {
        s += '<button class="opt' + (f[group][k] ? ' on' : '') + '" data-group="' + group + '" data-key="' + esc(k) + '"><span class="ck"></span>' +
          (colors ? '<span class="sw" style="background:' + colors[k] + '"></span>' : '') +
          '<span class="lbl">' + esc(label ? label(k) : k) + '</span><span class="n">' + fmt(counts[k] || 0) + '</span></button>';
      });
      return s;
    };
    var chips = function (group, keys, counts) {
      var s = '<div class="chips">';
      keys.forEach(function (k) { s += '<button class="chip' + (f[group][k] ? ' on' : '') + '" data-group="' + group + '" data-key="' + esc(k) + '">' + esc(k) + (counts[k] ? ' <span class="mono">' + counts[k] + '</span>' : '') + '</button>'; });
      return s + '</div>';
    };
    if (S.tab === 'pipe') {
      var stC = countBy('statuses', 'status'), stA = {};
      filtered('statuses').forEach(function (r) { stA[r.status] = (stA[r.status] || 0) + r.area; });
      h += '<div class="p-sec"><p class="p-title">상태</p><p class="p-hint">눌러서 켜고 끄기 · Shift+클릭은 그것만<br>지연·장기미착공은 기본 숨김</p>';
      PIPE_STATUS.forEach(function (s) {
        h += '<button class="opt' + (f.statuses[s.k] ? ' on' : '') + '" data-group="statuses" data-key="' + esc(s.k) + '" title="' + esc(s.note || '') + '"><span class="ck"></span><span class="sw" style="background:' + s.c + '"></span>' +
          '<span class="lbl">' + esc(s.k) + '</span><span class="n">' + fmt(stC[s.k] || 0) + '</span></button>';
      });
      h += '<div class="chips" style="margin-top:6px"><button class="chip" data-pdef="1">기본(진행 중심)</button><button class="chip" data-pall="1">전체 상태</button></div></div>';
      h += '<div class="p-sec"><p class="p-title">권역</p>' + chips('regions', P.regionList, countBy('regions', 'region')) + '</div>';
      h += '<div class="p-sec"><p class="p-title">예상 준공 연도</p>' + chips('years', P.yearList, countBy('years', 'dueYear')) + '</div>';
    } else if (S.tab === 'centers') {
      var C = S.data.centers;
      h += '<div class="p-sec"><p class="p-title">지도에 표시할 권역</p><p class="p-hint">눌러서 켜고 끄기 · Shift+클릭은 그것만</p>' +
        opts('regions', C.regionList, C.regionColor, countBy('regions', 'region'), stripNo) + '</div>';
      if (S.data.floors) {
        var nLp = filtered('lp').filter(function (r) { return r.lp; }).length;
        h += '<div class="p-sec"><p class="p-title">라지플레이트</p><p class="p-hint">기준(가장 넓은 층 면적)</p><div class="seg period lpstep" role="group" aria-label="라지플레이트 기준">' +
          LP_STEPS.map(function (t) { return '<button type="button" data-lpt="' + t + '" class="' + (S.lpT === t ? 'on' : '') + '">' + (t / 1000) + '천평</button>'; }).join('') + '</div>' +
          '<div class="seg period" role="group" aria-label="라지플레이트 필터">' +
          '<button type="button" data-lp="0" class="' + (f.lp ? '' : 'on') + '">전체</button>' +
          '<button type="button" data-lp="1" class="' + (f.lp ? 'on' : '') + '">라지플레이트만 (' + fmt(nLp) + ')</button></div>' +
          '<p class="p-hint">가장 넓은 층이 ' + fmt(S.lpT) + '평 이상인 동이 있는 센터 · 건축물대장 층별개요 기준</p></div>';
      }
    } else {
      var D = S.data.deals;
      h += '<div class="p-sec"><p class="p-title">평가</p><p class="p-hint">시트의 셀 색 기준 · Shift+클릭은 그것만</p>' +
        opts('grades', Object.keys(GRADE_COLORS), GRADE_COLORS, countBy('grades', 'grade')) + '</div>';
      var per = periodOf(D);
      h += '<div class="p-sec"><p class="p-title">거래시기</p><div class="seg period" role="group" aria-label="기간">' +
        '<button type="button" data-period="5y" class="' + (per === '5y' ? 'on' : '') + '">최근 5개년 (' + recentFrom() + '~)</button>' +
        '<button type="button" data-period="all" class="' + (per === 'all' ? 'on' : '') + '">전체</button></div>' +
        chips('years', D.yearList, countBy('years', 'year')) + '</div>';
      h += '<div class="p-sec"><p class="p-title">구분</p>' + chips('types', D.typeList, countBy('types', 'type')) + '</div>';
    }
    if (S.tab === 'centers' || S.tab === 'pipe') h += ghostSec();
    h += '<div class="p-sec"><p class="p-title">원 크기</p><p class="p-hint">연면적이 클수록 약간 커집니다</p><div class="sizes">';
    [10000, 30000, 100000].forEach(function (a) {
      var s = baseSize(a);
      h += '<div><i style="width:' + s + 'px;height:' + s + 'px"></i>' + fmt(a / 10000) + '만평</div>';
    });
    h += '</div><p class="p-note">' + (S.tab === 'pipe' ? '건축HUB 인허가(창고시설 신축·개축·재축) 기준 · 예상준공은 착공일 + 규모별 표준 공기로 추정합니다.' : '멸실된 센터는 표시하지 않습니다.') + ' 같은 위치의 작은 원은 큰 원 위에 그려집니다.</p></div>';
    var el = $('panel');
    el.innerHTML = h;
    el.querySelectorAll('[data-ghost]').forEach(function (b) {
      b.addEventListener('click', function () { var key = b.getAttribute('data-ghost'); GHOST_ON[key] = !GHOST_ON[key]; drawGhosts(); renderPanel(); });
    });
    el.querySelectorAll('[data-goto]').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-goto')); });
    });
    el.querySelectorAll('[data-pdef],[data-pall]').forEach(function (b) {
      b.addEventListener('click', function () { var all = b.hasAttribute('data-pall'); PIPE_STATUS.forEach(function (s) { f.statuses[s.k] = all || s.on; }); draw(); });
    });
    el.querySelectorAll('[data-period]').forEach(function (b) {
      b.addEventListener('click', function () { setPeriod(S.data.deals, b.getAttribute('data-period')); draw(); });
    });
    el.querySelectorAll('[data-lpt]').forEach(function (b) {
      b.addEventListener('click', function () { setLpT(Number(b.getAttribute('data-lpt'))); draw(); if (S.sel.centers) renderDetail(S.sel.centers); });
    });
    el.querySelectorAll('[data-lp]').forEach(function (b) {
      b.addEventListener('click', function () { S.f.centers.lp = b.getAttribute('data-lp') === '1'; draw(); });
    });
    el.querySelectorAll('[data-group]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        var m = f[b.getAttribute('data-group')], key = b.getAttribute('data-key');
        if (e.shiftKey || e.altKey) {
          var only = Object.keys(m).every(function (x) { return m[x] === (x === key); });
          Object.keys(m).forEach(function (x) { m[x] = only ? true : x === key; });   // 이미 '그것만'이면 전체로
        } else m[key] = !m[key];
        draw();
      });
    });
  }

  function renderCount(list, onMap) {
    var total = S.data[S.tab].rows.filter(function (r) { return !r.demolished; }).length;
    var c = $('count');
    if (c) c.innerHTML = '<b>' + fmt(list.length) + '</b>' + (S.tab === 'deals' || S.tab === 'pipe' ? '건' : '곳') + ' / 전체 ' + fmt(total) + (list.length !== onMap ? ' · 지도 표시 ' + fmt(onMap) : '');
  }

  /* ---------------- 요약(한 줄 요약 + 작은 지표 카드) ---------------- */
  function tile(label, val, unit, sub, cls) {
    return '<div class="kpi"><span class="kpi-label">' + label + '</span><span class="kpi-val' + (cls ? ' ' + cls : '') + '">' + val + (unit ? '<small>' + unit + '</small>' : '') + '</span>' +
      (sub ? '<span class="kpi-sub">' + sub + '</span>' : '') + '</div>';
  }
  function man(n) { return (n / 10000).toFixed(1); }
  function median(a) { if (!a.length) return null; a = a.slice().sort(function (x, y) { return x - y; }); var m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
  function delta(n, unit) { return n > 0 ? '<span class="up">+' + fmt(n) + unit + '</span>' : n < 0 ? '<span class="dn">' + fmt(n) + unit + '</span>' : '±0' + unit; }
  function condText() {
    var f = S.f[S.tab], parts = [];
    if (f.min && (f.max == null || f.max === '')) parts.push('연면적 ' + areaLabel(f.min).replace('↑', ' 이상'));
    else if (f.min || f.max) parts.push('연면적 ' + (f.min ? fmt(f.min) : '0') + '~' + (f.max ? fmt(f.max) : '') + '평');
    ['regions', 'grades', 'years', 'types'].forEach(function (k) { if (f[k] && Object.keys(f[k]).some(function (x) { return !f[k][x]; })) parts.push('일부 ' + { regions: '권역', grades: '평가', years: S.tab === 'pipe' ? '준공연도' : '거래시기', types: '구분' }[k]); });
    if (f.statuses) {
      var dflt = PIPE_STATUS.every(function (s) { return !!f.statuses[s.k] === s.on; });
      var allOn = PIPE_STATUS.every(function (s) { return f.statuses[s.k]; });
      if (allOn) parts.push('전체 상태'); else if (!dflt) parts.push('일부 상태');
    }
    if (f.lp) parts.push('라지플레이트(최대층 ' + fmt(S.lpT) + '평↑)');
    if (f.q) parts.push("검색어 '" + esc(f.q) + "'");
    return parts.length ? parts.join(' · ') + ' 조건에서' : '전체 기준으로';
  }
  function qIndex(w) { var m = /^(\d{2})\.(\d)Q/.exec(w || ''); return m ? Number(m[1]) * 4 + Number(m[2]) - 1 : null; }
  function qLabel(i) { return String(Math.floor(i / 4)).padStart(2, '0') + '.' + (i % 4 + 1) + 'Q'; }

  function renderKpis(list) {
    if (S.tab === 'wh') return whKpis(list);
    if (S.tab === 'pipe') return pipeKpis(list);
    var h = '', take = '';
    if (S.tab === 'centers') {
      var C = S.data.centers;
      var total = C.rows.filter(function (r) { return !r.demolished; }).length;
      var sum = list.reduce(function (a, r) { return a + (r.area || 0); }, 0);
      var areas = list.map(function (r) { return r.area; }).filter(Boolean);
      var big = list.filter(function (r) { return r.area >= 30000; });
      var yr = new Date().getFullYear();
      var recent = list.filter(function (r) { return Number(String(r.done).slice(0, 4)) >= yr - 2; });
      var traded = list.filter(function (r) { return has(g(C, r, '거래가격(억원)')); });
      var pp = traded.map(function (r) { return num(g(C, r, '평단가')); }).filter(function (x) { return x && x > 0; });
      var by = {};
      list.forEach(function (r) { by[r.region] = (by[r.region] || 0) + r.area; });
      var rank = Object.keys(by).sort(function (a, b) { return by[b] - by[a]; });
      var pct = function (k) { return sum ? Math.round(by[k] / sum * 100) : 0; };
      var areaSum = function (arr) { return man(arr.reduce(function (a, r) { return a + r.area; }, 0)); };
      h += tile('표시 센터', fmt(list.length), '곳', '전체 ' + fmt(total) + '곳 중');
      h += tile('연면적 합계', man(sum), '만평', '평균 ' + fmt(areas.length ? sum / areas.length : 0) + '평');
      h += tile('3만평 이상', fmt(big.length), '곳', '연면적 ' + areaSum(big) + '만평');
      h += tile('최근 3년 준공', fmt(recent.length), '곳', (yr - 2) + '~' + yr + ' · ' + areaSum(recent) + '만평');
      h += tile('최대 권역', rank.length ? esc(stripNo(rank[0])) : '-', '', rank.length ? '연면적 비중 ' + pct(rank[0]) + '%' : '', 'txt');
      h += tile('거래가 있는 센터', fmt(traded.length), '곳', '평단가 중앙값 ' + (pp.length ? fmt(median(pp)) + '만원' : '-'));
      take = condText() + ' 센터는 <b>' + fmt(list.length) + '곳</b>, 연면적 <b>' + man(sum) + '만평</b>입니다. ' +
        (rank.length ? '권역별로는 ' + rank.slice(0, 3).map(function (k) { return esc(stripNo(k)) + '(' + pct(k) + '%)'; }).join('·') + ' 순으로 크고, ' : '') +
        '최근 3년 준공은 <b>' + fmt(recent.length) + '곳 · ' + areaSum(recent) + '만평</b>입니다.';
      $('sumNote').textContent = S.stampText ? S.stampText.centers : '';
    } else {
      var D = S.data.deals;
      var done = list.filter(function (r) { return r.year !== '진행중'; });
      var priced = done.filter(function (r) { return r.price; });
      var amt = priced.reduce(function (a, r) { return a + r.price; }, 0);
      var pp2 = done.map(function (r) { return num(g(D, r, '평단가(만원)')); }).filter(function (x) { return x && x > 0; });
      var caps = done.map(function (r) { return num(g(D, r, 'Cap.rate')); }).filter(function (x) { return x && x > 0 && x < 20; });
      var qs = done.map(function (r) { return qIndex(r.when); }).filter(function (x) { return x != null; });
      var last = qs.length ? Math.max.apply(null, qs) : null;
      var inQ = function (lo, hi) { return done.filter(function (r) { var q = qIndex(r.when); return q != null && q >= lo && q <= hi; }); };
      var cur = last != null ? inQ(last - 3, last) : [], prev = last != null ? inQ(last - 7, last - 4) : [];
      var buyers = {};
      priced.forEach(function (r) { var b = clean(g(D, r, '매수자')); if (b) { buyers[b] = buyers[b] || { n: 0, a: 0 }; buyers[b].n++; buyers[b].a += r.price; } });
      var topB = Object.keys(buyers).sort(function (a, b) { return buyers[b].a - buyers[a].a; })[0];
      var money = function (v) { return v >= 10000 ? [(v / 10000).toFixed(2), '조원'] : [fmt(v), '억원']; };
      var m = money(amt);
      h += tile('완료 거래', fmt(done.length), '건', '진행중 ' + fmt(list.length - done.length) + '건');
      h += tile('거래금액 합계', m[0], m[1], '건당 평균 ' + fmt(priced.length ? amt / priced.length : 0) + '억원');
      h += tile('최근 4개 분기', fmt(cur.length), '건', last != null ? '직전 4개 분기 대비 ' + delta(cur.length - prev.length, '건') : '');
      h += tile('평단가 중앙값', pp2.length ? fmt(median(pp2)) : '-', '만원/평', '값이 있는 ' + pp2.length + '건 기준');
      h += tile('Cap 중앙값', caps.length ? median(caps).toFixed(2) : '-', '%', caps.length + '건 기준');
      h += tile('최대 매수자', topB ? esc(topB) : '-', '', topB ? buyers[topB].n + '건 · ' + fmt(buyers[topB].a) + '억원' : '', 'txt');
      take = condText() + ' 완료 거래는 <b>' + fmt(done.length) + '건</b>, 공개된 매매가 합 <b>' + m[0] + m[1] + '</b>이고 진행중 딜은 <b>' + fmt(list.length - done.length) + '건</b>입니다.' +
        (last != null ? ' 최근 4개 분기(' + qLabel(last - 3) + '~' + qLabel(last) + ') 거래는 <b>' + fmt(cur.length) + '건</b>으로 직전 4개 분기 ' + fmt(prev.length) + '건보다 ' + (cur.length > prev.length ? '늘었습니다.' : cur.length < prev.length ? '줄었습니다.' : '같습니다.') : '');
      $('sumNote').textContent = S.stampText ? S.stampText.deals : '';
    }
    $('kpis').innerHTML = h;
    $('take').innerHTML = take;
  }

  /* ---------------- 물류창고업 등록 DB ---------------- */
  // 업체 색: 전체 등록면적 상위 8곳은 고정 색(필터를 바꿔도 색 유지), 나머지 주요업체는 회색, 미분류는 연회색
  var WH_PAL = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];
  var WH_OTHERS = '그 외(미분류)', WH_MINOR = '#8a92a3', WH_UNCLS = '#c9ced6';
  var WH_REGIONS = ['수도권', '충청권', '동남권', '대경권', '호남권', '강원권', '제주권', '미상'];

  function whPrep(d) {
    var names = d.groups.map(function (g) { return g.name; });
    var rows = d.rows.map(function (a, i) {
      var g = names[a[2]] || WH_OTHERS;
      return { kind: 'wh', id: 'w' + i, lat: a[0], lng: a[1], group: g, name: a[3] || '(이름 없음)', addr: a[4] || '', sido: a[5] || '미상',
        gen: a[6] || 0, cold: a[7] || 0, yard: a[8] || 0, lic: a[9] || '', area: (a[6] || 0) + (a[7] || 0),
        region: (d.regionOf || {})[a[5]] || '미상', text: [a[3], g, a[4], a[5]].join(' ').toLowerCase() };
    });
    var tot = {};
    rows.forEach(function (r) { tot[r.group] = (tot[r.group] || 0) + r.area; });
    var order = names.filter(function (n) { return n !== WH_OTHERS && tot[n]; }).sort(function (a, b) { return tot[b] - tot[a]; });
    var color = {};
    order.forEach(function (n, i) { color[n] = i < WH_PAL.length ? WH_PAL[i] : WH_MINOR; });
    color[WH_OTHERS] = WH_UNCLS;
    var W = { rows: rows, order: order.concat([WH_OTHERS]), color: color, asOf: d.asOf || '', core: {} };
    d.groups.forEach(function (g) { W.core[g.name] = g.core; });
    var f = S.f.wh;
    W.order.forEach(function (n) { f.groups[n] = true; });
    WH_REGIONS.forEach(function (n) { f.regions[n] = true; });
    S.data.wh = W;
  }

  function whLoad() {
    if (S.whLoading) return;
    S.whLoading = true;
    $('take').textContent = '물류창고업 등록 DB를 불러오는 중… (처음 한 번은 10~20초 걸릴 수 있습니다)';
    $('kpis').innerHTML = '';
    var url = CFG.apiUrl + (CFG.apiUrl.indexOf('?') >= 0 ? '&' : '?') + 'set=wh&k=' + encodeURIComponent(S.pw || '') + '&t=' + Date.now();
    fetch(url, { redirect: 'follow' }).then(function (r) { return r.json(); }).then(function (d) {
      S.whLoading = false;
      if (!d || !d.ok) { $('take').textContent = '물류창고업 등록 DB를 불러오지 못했습니다. ' + ((d && d.message) || ''); return; }
      whPrep(d);
      if (S.tab === 'wh') switchTab('wh');
    }).catch(function (err) {
      S.whLoading = false;
      $('take').textContent = '물류창고업 등록 DB를 불러오지 못했습니다. (' + (err && err.message ? err.message : err) + ')';
    });
  }

  function pyLabel(a) { return a >= 10000 ? (a / 10000).toFixed(1) + '만평' : fmt(a) + '평'; }

  function whOn() { var f = S.f.wh; return S.data.wh.order.filter(function (n) { return f.groups[n]; }); }
  function whSolo(name) {
    var m = S.f.wh.groups, keys = Object.keys(m);
    var only = keys.every(function (x) { return m[x] === (x === name); });
    keys.forEach(function (x) { m[x] = only ? true : x === name; });   // 이미 그 업체만 보고 있으면 전체로
    draw();
  }

  function whKpis(list) {
    var W = S.data.wh, h = '';
    var all = W.rows.length;
    var sum = 0, gen = 0, cold = 0, cap = 0, by = {};
    list.forEach(function (r) { sum += r.area; gen += r.gen; cold += r.cold; if (r.region === '수도권') cap += r.area; by[r.group] = (by[r.group] || 0) + r.area; });
    var rank = Object.keys(by).filter(function (n) { return n !== WH_OTHERS; }).sort(function (a, b) { return by[b] - by[a]; });
    var cut = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
    var recent = list.filter(function (r) { return r.lic >= cut; });
    var pct = function (v) { return sum ? Math.round(v / sum * 1000) / 10 : 0; };
    h += tile('등록 센터', fmt(list.length), '곳', '영업중 전체 ' + fmt(all) + '곳 중');
    h += tile('등록면적 합계', man(sum), '만평', '상온 ' + man(gen) + ' · 저온 ' + man(cold) + '만평');
    h += tile('수도권 비중', pct(cap), '%', '수도권 ' + man(cap) + '만평');
    h += tile('1위 업체', rank.length ? esc(rank[0]) : '-', '', rank.length ? pyLabel(by[rank[0]]) + ' · 점유율 ' + pct(by[rank[0]]) + '%' : '', 'txt');
    h += tile('저온 비중', pct(cold), '%', '저온 ' + man(cold) + '만평');
    h += tile('최근 12개월 신규', fmt(recent.length), '곳', pyLabel(recent.reduce(function (a, r) { return a + r.area; }, 0)) + ' 신규 등록');
    $('kpis').innerHTML = h;
    var on = whOn();
    var cond = on.length === 1 ? "'" + esc(on[0]) + "' " : (on.length < W.order.length ? '선택한 ' + on.length + '개 업체의 ' : '');
    var base = condText();
    $('take').innerHTML = base + ' ' + cond + '물류창고업 등록 센터는 <b>' + fmt(list.length) + '곳</b>, 등록면적 <b>' + man(sum) + '만평</b>입니다. ' +
      (on.length > 1 && rank.length ? '업체별로는 ' + rank.slice(0, 3).map(function (n) { return esc(n) + '(' + pct(by[n]) + '%)'; }).join('·') + ' 순이고, ' : '') +
      '수도권 비중은 <b>' + pct(cap) + '%</b>입니다. <span class="muted">(등록면적 기준 — 자가물류 등 미등록 센터는 빠짐)</span>';
    $('sumNote').textContent = '물류창고업 등록 DB ' + (W.asOf || '') + ' 수집 기준';
  }

  function whPanel() {
    var W = S.data.wh, f = S.f.wh, h = '';
    var cnt = {}, area = {};
    filtered('groups').forEach(function (r) { cnt[r.group] = (cnt[r.group] || 0) + 1; area[r.group] = (area[r.group] || 0) + r.area; });
    var rc = {};
    filtered('regions').forEach(function (r) { rc[r.region] = (rc[r.region] || 0) + 1; });
    h += '<div class="p-sec"><p class="p-title">업체</p><p class="p-hint">이름을 누르면 그 업체만 · 다시 누르면 전체 · □는 켜고 끄기</p>' +
      '<div class="chips" style="margin-bottom:6px"><button class="chip" data-wh="all">전체</button><button class="chip" data-wh="named">미분류 숨기기</button></div>';
    W.order.forEach(function (n) {
      h += '<button class="opt' + (f.groups[n] ? ' on' : '') + '" data-whg="' + esc(n) + '"><span class="ck" data-ck="1"></span><span class="sw" style="background:' + W.color[n] + '"></span>' +
        '<span class="lbl">' + esc(n) + '</span><span class="n">' + fmt(cnt[n] || 0) + '</span></button>';
    });
    h += '</div><div class="p-sec"><p class="p-title">권역</p><div class="chips">';
    WH_REGIONS.forEach(function (k) { if (rc[k] || !f.regions[k]) h += '<button class="chip' + (f.regions[k] ? ' on' : '') + '" data-whr="' + k + '">' + k + ' <span class="mono">' + (rc[k] || 0) + '</span></button>'; });
    h += '</div></div><div class="p-sec"><p class="p-title">지도 범위</p><div class="chips"><button class="chip" data-view="cap">수도권</button><button class="chip" data-view="kr">전국</button></div>' +
      '<p class="p-note">영업중·등록면적이 있는 건만 표시합니다. 중복 등록 의심 건은 1건만 남겼습니다.</p></div>';
    var el = $('panel');
    el.innerHTML = h;
    el.querySelectorAll('[data-period]').forEach(function (b) {
      b.addEventListener('click', function () { setPeriod(S.data.deals, b.getAttribute('data-period')); draw(); });
    });
    el.querySelectorAll('[data-whg]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        var n = b.getAttribute('data-whg');
        if (e.target.getAttribute('data-ck') || e.shiftKey) { f.groups[n] = !f.groups[n]; draw(); } else whSolo(n);
      });
    });
    el.querySelectorAll('[data-wh]').forEach(function (b) {
      b.addEventListener('click', function () {
        var v = b.getAttribute('data-wh');
        W.order.forEach(function (n) { f.groups[n] = v === 'all' ? true : n !== WH_OTHERS; });
        draw();
      });
    });
    el.querySelectorAll('[data-whr]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        var k = b.getAttribute('data-whr'), m = f.regions;
        if (e.shiftKey) { var only = Object.keys(m).every(function (x) { return m[x] === (x === k); }); Object.keys(m).forEach(function (x) { m[x] = only ? true : x === k; }); }
        else m[k] = !m[k];
        draw();
      });
    });
    el.querySelectorAll('[data-view]').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = window.kakao.maps;
        if (b.getAttribute('data-view') === 'kr') { S.map.setLevel(13); S.map.setCenter(new k.LatLng(36.3, 127.8)); }
        else { S.map.setLevel(10); S.map.setCenter(new k.LatLng(37.33, 127.22)); }
      });
    });
  }

  // 차트·표: 업체 필터는 빼고(다른 필터만 적용) 전체 업체를 보여 주고, 선택된 업체를 강조
  function whCharts() {
    var W = S.data.wh, f = S.f.wh, base = filtered('groups');
    var agg = {}, total = { cnt: 0, area: 0, gen: 0, cold: 0, yard: 0, cap: 0, nCnt: 0, nArea: 0, reg: {} };
    var cut = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
    W.order.forEach(function (n) { agg[n] = { cnt: 0, area: 0, gen: 0, cold: 0, yard: 0, cap: 0, nCnt: 0, nArea: 0, reg: {} }; });
    base.forEach(function (r) {
      [agg[r.group], total].forEach(function (a) {
        a.cnt++; a.area += r.area; a.gen += r.gen; a.cold += r.cold; a.yard += r.yard;
        if (r.region === '수도권') a.cap += r.area;
        if (r.lic >= cut) { a.nCnt++; a.nArea += r.area; }
        a.reg[r.region] = (a.reg[r.region] || 0) + r.area;
      });
    });
    var named = W.order.filter(function (n) { return n !== WH_OTHERS && agg[n].cnt; }).sort(function (a, b) { return agg[b].area - agg[a].area; });
    var dim = function (n) { return f.groups[n] ? '' : ' dim'; };
    var pct = function (v) { return total.area ? (v / total.area * 100).toFixed(1) : '0.0'; };

    // 1) 업체별 등록면적 막대(가로)
    var bars = named.slice(0, 15), maxA = Math.max.apply(null, bars.map(function (n) { return agg[n].area; }).concat([1]));
    var boxW = $('whCharts').clientWidth || ($('kpis').clientWidth || 1000);
    var rowH = 24, labW = 118, valW = 124, W0 = Math.max(380, Math.round(boxW >= 1000 ? boxW * 0.6 - 48 : boxW - 36)), plotW = W0 - labW - valW, H0 = bars.length * rowH + 6;
    var svg = '<svg class="whbar" width="' + W0 + '" height="' + H0 + '" viewBox="0 0 ' + W0 + ' ' + H0 + '" role="img" aria-label="업체별 등록면적 막대그래프">';
    bars.forEach(function (n, i) {
      var a = agg[n], y = i * rowH + 4, w = Math.max(2, a.area / maxA * plotW);
      svg += '<g class="bar' + dim(n) + '" data-solo="' + esc(n) + '"><title>' + esc(n) + ' · ' + fmt(a.area) + '평 (' + a.cnt + '곳) · 상온 ' + fmt(a.gen) + ' / 저온 ' + fmt(a.cold) + '</title>' +
        '<rect class="hit" x="0" y="' + (y - 2) + '" width="' + W0 + '" height="' + rowH + '"></rect>' +
        '<text class="lab" x="' + (labW - 8) + '" y="' + (y + 13) + '" text-anchor="end">' + esc(n) + '</text>' +
        '<rect x="' + labW + '" y="' + (y + 2) + '" width="' + w + '" height="14" rx="3" fill="' + W.color[n] + '"></rect>' +
        '<text class="val" x="' + (labW + w + 6) + '" y="' + (y + 13) + '">' + man(a.area) + '만평 · ' + pct(a.area) + '%</text></g>';
    });
    svg += '</svg>';

    // 2) 업체별 비중 도넛(상위 8 + 기타 주요업체 + 미분류)
    var top = named.slice(0, 8), restA = named.slice(8).reduce(function (s, n) { return s + agg[n].area; }, 0);
    var parts = top.map(function (n) { return { n: n, v: agg[n].area, c: W.color[n] }; });
    if (restA) parts.push({ n: '기타 주요업체', v: restA, c: WH_MINOR });
    if (agg[WH_OTHERS].area) parts.push({ n: WH_OTHERS, v: agg[WH_OTHERS].area, c: WH_UNCLS });
    var cx = 110, cy = 110, R = 100, r0 = 62, ang = -Math.PI / 2, tot = parts.reduce(function (s, p) { return s + p.v; }, 0) || 1;
    var pie = '<svg class="whpie" viewBox="0 0 220 220" role="img" aria-label="업체별 비중 원그래프">';
    parts.forEach(function (p) {
      var a1 = ang, a2 = ang + p.v / tot * Math.PI * 2; ang = a2;
      if (a2 - a1 >= Math.PI * 2 - 1e-6) a2 -= 1e-4;
      var large = a2 - a1 > Math.PI ? 1 : 0;
      var P = function (rr, t) { return (cx + rr * Math.cos(t)).toFixed(2) + ' ' + (cy + rr * Math.sin(t)).toFixed(2); };
      pie += '<path class="seg' + (p.n === '기타 주요업체' ? '' : dim(p.n)) + '"' + (W.color[p.n] ? ' data-solo="' + esc(p.n) + '"' : '') + ' d="M' + P(R, a1) + ' A' + R + ' ' + R + ' 0 ' + large + ' 1 ' + P(R, a2) + ' L' + P(r0, a2) + ' A' + r0 + ' ' + r0 + ' 0 ' + large + ' 0 ' + P(r0, a1) + ' Z" fill="' + p.c + '"><title>' + esc(p.n) + ' ' + (p.v / tot * 100).toFixed(1) + '% · ' + man(p.v) + '만평</title></path>';
    });
    pie += '<text class="pie-num" x="' + cx + '" y="' + (cy - 2) + '" text-anchor="middle">' + man(total.area) + '</text><text class="pie-unit" x="' + cx + '" y="' + (cy + 16) + '" text-anchor="middle">만평 · ' + fmt(total.cnt) + '곳</text></svg>';
    var lg = '<div class="pie-legend">';
    parts.forEach(function (p) { lg += '<div class="li' + (p.n === '기타 주요업체' ? '' : dim(p.n)) + '"' + (W.color[p.n] ? ' data-solo="' + esc(p.n) + '"' : '') + '><i style="background:' + p.c + '"></i><span>' + esc(p.n) + '</span><b>' + (p.v / tot * 100).toFixed(1) + '%</b></div>'; });
    lg += '</div>';

    // 3) 업체별 현황 표
    var t = '<table class="subtable whtab"><thead><tr><th>업체(그룹)</th><th class="r">등록건수</th><th class="r">합계(평)</th><th class="r">상온(평)</th><th class="r">저온(평)</th><th class="r">보관장소(평)</th><th class="r">점유율</th><th class="r">수도권 비중</th><th class="r">최근12개월 신규</th></tr></thead><tbody>';
    named.concat(agg[WH_OTHERS].cnt ? [WH_OTHERS] : []).forEach(function (n) {
      var a = agg[n];
      t += '<tr class="' + dim(n) + '" data-solo="' + esc(n) + '"><td><span class="sw" style="background:' + W.color[n] + '"></span>' + esc(n) + '</td><td class="r">' + fmt(a.cnt) + '</td><td class="r">' + fmt(a.area) + '</td><td class="r">' + fmt(a.gen) + '</td><td class="r">' + fmt(a.cold) + '</td><td class="r">' + fmt(a.yard) + '</td><td class="r">' + pct(a.area) + '%</td><td class="r">' + (a.area ? (a.cap / a.area * 100).toFixed(1) : '0.0') + '%</td><td class="r">' + a.nCnt + '곳 · ' + fmt(a.nArea) + '평</td></tr>';
    });
    t += '<tr class="sum"><td>합계</td><td class="r">' + fmt(total.cnt) + '</td><td class="r">' + fmt(total.area) + '</td><td class="r">' + fmt(total.gen) + '</td><td class="r">' + fmt(total.cold) + '</td><td class="r">' + fmt(total.yard) + '</td><td class="r">100%</td><td class="r">' + (total.area ? (total.cap / total.area * 100).toFixed(1) : '0.0') + '%</td><td class="r">' + total.nCnt + '곳 · ' + fmt(total.nArea) + '평</td></tr></tbody></table>';

    // 4) 업체 × 권역 등록면적 표
    var t2 = '<table class="subtable whtab"><thead><tr><th>업체(그룹)</th>' + WH_REGIONS.filter(function (k) { return total.reg[k]; }).map(function (k) { return '<th class="r">' + k + '</th>'; }).join('') + '</tr></thead><tbody>';
    var regs = WH_REGIONS.filter(function (k) { return total.reg[k]; });
    named.concat(agg[WH_OTHERS].cnt ? [WH_OTHERS] : []).forEach(function (n) {
      t2 += '<tr class="' + dim(n) + '" data-solo="' + esc(n) + '"><td><span class="sw" style="background:' + W.color[n] + '"></span>' + esc(n) + '</td>' + regs.map(function (k) { return '<td class="r">' + (agg[n].reg[k] ? fmt(agg[n].reg[k]) : '–') + '</td>'; }).join('') + '</tr>';
    });
    t2 += '<tr class="sum"><td>합계</td>' + regs.map(function (k) { return '<td class="r">' + fmt(total.reg[k]) + '</td>'; }).join('') + '</tr></tbody></table>';

    var el = $('whCharts');
    el.innerHTML = '<div class="sec-label"><h2>업체별 등록면적</h2><span>막대·원·표를 누르면 그 업체만 지도에 표시 · 업체 필터를 뺀 나머지 조건 기준</span></div>' +
      '<div class="whgrid"><section class="card whcard"><div class="card-head"><b>업체별 등록면적</b><span class="count">상위 15개 업체 · 미분류 제외</span></div><div class="whbody">' + svg + '</div></section>' +
      '<section class="card whcard"><div class="card-head"><b>업체별 비중</b><span class="count">등록면적 기준</span></div><div class="whbody pie-wrap">' + pie + lg + '</div></section></div>' +
      '<section class="card whcard mt"><div class="card-head"><b>업체별 현황</b><span class="count">단위: 평 · 신규 = 인허가일 최근 12개월</span></div><div class="tablewrap">' + t + '</div></section>' +
      '<section class="card whcard mt"><div class="card-head"><b>업체 × 권역 등록면적</b><span class="count">단위: 평</span></div><div class="tablewrap">' + t2 + '</div></section>';
    el.querySelectorAll('[data-solo]').forEach(function (b) {
      b.addEventListener('click', function () { whSolo(b.getAttribute('data-solo')); $('map').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
    });
  }

  function whInfo(r) {
    var h = '<button class="x" title="닫기">×</button><h3>' + esc(r.name) + '</h3>';
    h += '<div class="tags"><span class="pill" style="color:' + (r.group === WH_OTHERS ? '#6b7280' : colorOf(r)) + '">' + esc(r.group === WH_OTHERS ? '미분류' : r.group) + '</span><span class="tag">' + esc(r.sido) + '</span>' + (r.cold ? '<span class="tag">저온 포함</span>' : '') + '</div><table>';
    h += row('등록면적', fmt(r.area) + '평');
    h += row('상온/저온', fmt(r.gen) + ' / ' + fmt(r.cold) + '평');
    h += row('보관장소', r.yard ? fmt(r.yard) + '평' : '');
    h += row('인허가일', r.lic);
    h += row('주소', r.addr);
    return h + '</table><button class="go">세부 내용 보기 ↓</button>';
  }

  function whDetail(r) {
    var h = '<div class="dhead"><h2>' + esc(r.name) + '</h2><span class="pill" style="color:' + (r.group === WH_OTHERS ? '#6b7280' : colorOf(r)) + '">' + esc(r.group === WH_OTHERS ? '미분류' : r.group) + '</span><span class="tag">' + esc(r.region) + '</span></div>';
    h += dkpis([['등록면적', fmt(r.area) + '평'], ['상온', fmt(r.gen) + '평'], ['저온', fmt(r.cold) + '평'], ['보관장소', r.yard ? fmt(r.yard) + '평' : ''], ['인허가일', r.lic]]);
    h += '<div class="dgrid">';
    h += card('기본 정보', kv([['업체(그룹)', r.group], ['사업장명', r.name], ['주소', r.addr], ['시도', r.sido], ['권역', r.region], ['인허가일', r.lic]]));
    h += card('등록면적', kv([['상온(일반창고)', fmt(r.gen) + '평'], ['저온(냉동·냉장)', fmt(r.cold) + '평'], ['보관장소', fmt(r.yard) + '평 (합계 제외)'], ['합계', fmt(r.area) + '평 (' + fmt(r.area * 3.305785) + '㎡)']]));
    h += '</div>';
    h += related(r, 'centers', '이 위치의 물류센터 DB');
    h += '<p class="geo">좌표: 행안부 원자료(중부원점 TM → 위경도 변환). 물류창고업 등록 기준이라 실제 센터 연면적과 다를 수 있습니다.</p>';
    return h;
  }

  /* ---------------- 공급 파이프라인 ---------------- */
  function pipeStatus(raw) {
    raw = String(raw || '').trim();
    for (var i = 0; i < PIPE_STATUS.length; i++) if (PIPE_STATUS[i].raw.indexOf(raw) >= 0 || PIPE_STATUS[i].k === raw) return i;
    return -1;
  }

  function pipePrep(d) {
    var P = d.pipe;
    P.ix = index(P.headers);
    var regions = {}, years = {};
    P.color = {};
    PIPE_STATUS.forEach(function (s) { P.color[s.k] = s.c; });
    P.rows.forEach(function (r) {
      r.kind = 'pipe'; r.id = 'p' + r.r;
      var addr = g(P, r, '소재지(지번)');
      r.name = clean(g(P, r, '건물명')) || (addr.split(' ').slice(-2).join(' ').replace(/번지/g, '') + ' 창고');
      r.area = num(g(P, r, '연면적(평)')) || 0;
      var si = pipeStatus(g(P, r, '상태'));
      r.statusIx = si < 0 ? 99 : si;
      r.status = si < 0 ? (clean(g(P, r, '상태')) || '미상') : PIPE_STATUS[si].k;
      if (si < 0 && !P.color[r.status]) P.color[r.status] = '#888';
      r.region = clean(g(P, r, '권역')) || '미상';
      r.sgg = clean(g(P, r, '시군구'));
      var done = String(g(P, r, '사용승인일')).replace(/[^0-9]/g, '');
      r.due = r.status === '최근 준공' && done.length >= 6 ? done.slice(0, 4) + '.' + done.slice(4, 6) : clean(g(P, r, '예상준공'));
      r.dueSort = r.due || '9999.99';
      r.dueYear = /^\d{4}/.test(r.due) ? r.due.slice(0, 4) : '미정';
      r.permit = String(g(P, r, '허가일')).replace(/[^0-9]/g, '');
      r.start = String(g(P, r, '실착공일')).replace(/[^0-9]/g, '');
      r.text = [r.name, addr, r.sgg, g(P, r, '광역(특별)시·도'), g(P, r, '메모'), r.status].join(' ').toLowerCase();
      regions[r.region] = 1; years[r.dueYear] = 1;
    });
    P.regionList = Object.keys(regions).sort();
    P.yearList = Object.keys(years).sort(function (a, b) { return a === '미정' ? 1 : b === '미정' ? -1 : a.localeCompare(b); });
    var f = S.f.pipe;
    PIPE_STATUS.forEach(function (s) { f.statuses[s.k] = s.on; });
    Object.keys(P.color).forEach(function (k) { if (f.statuses[k] === undefined) f.statuses[k] = true; });
    P.regionList.forEach(function (k) { f.regions[k] = true; });
    P.yearList.forEach(function (k) { f.years[k] = true; });
    P.generatedAt = d.generatedAt || '';
    S.data.pipe = P;
  }

  function pipeLoad(silent) {
    if (!silent) { $('take').textContent = '공급 파이프라인을 불러오는 중…'; $('kpis').innerHTML = ''; }
    if (S.pipeLoading) return;
    S.pipeLoading = true;
    var url = CFG.apiUrl + (CFG.apiUrl.indexOf('?') >= 0 ? '&' : '?') + 'set=pipe&k=' + encodeURIComponent(S.pw || '') + '&t=' + Date.now();
    fetch(url, { redirect: 'follow' }).then(function (r) { return r.json(); }).then(function (d) {
      S.pipeLoading = false;
      if (!d || !d.ok || !d.pipe) { if (S.tab === 'pipe') $('take').textContent = '공급 파이프라인을 불러오지 못했습니다. ' + ((d && d.message) || '(서버에 파이프라인 기능이 아직 배포되지 않았을 수 있습니다)'); return; }
      pipePrep(d);
      if (S.tab === 'pipe') switchTab('pipe');
      else if (S.tab === 'centers') { drawGhosts(); renderPanel(); }
    }).catch(function (err) {
      S.pipeLoading = false;
      if (S.tab === 'pipe') $('take').textContent = '공급 파이프라인을 불러오지 못했습니다. (' + (err && err.message ? err.message : err) + ')';
    });
  }

  function pipeKpis(list) {
    var P = S.data.pipe, f = S.f.pipe, h = '';
    var sumA = function (arr) { return arr.reduce(function (a, r) { return a + (r.area || 0); }, 0); };
    var by = function (k) { return list.filter(function (r) { return r.status === k; }); };
    var yr = String(new Date().getFullYear()), ny = String(+yr + 1);
    var building = list.filter(function (r) { return r.status !== '최근 준공'; });
    var dueThis = building.filter(function (r) { return r.dueYear === yr; }), dueNext = building.filter(function (r) { return r.dueYear === ny; });
    var con = by('공사중'), soon = by('준공 임박'), wait = by('미착공'), done = by('최근 준공');
    var sum = sumA(list);
    h += tile('표시 건수', fmt(list.length), '건', '전체 ' + fmt(P.rows.length) + '건 중');
    h += tile('연면적 합계', man(sum), '만평', '평균 ' + fmt(list.length ? sum / list.length : 0) + '평');
    h += tile('공사중', fmt(con.length + soon.length), '건', man(sumA(con) + sumA(soon)) + '만평 · 준공 임박 ' + soon.length + '건');
    h += tile(yr.slice(2) + '년 예상준공', man(sumA(dueThis)), '만평', dueThis.length + '건 (미준공)');
    h += tile(ny.slice(2) + '년 예상준공', man(sumA(dueNext)), '만평', dueNext.length + '건');
    h += tile('미착공(3년 이내)', fmt(wait.length), '건', man(sumA(wait)) + '만평');
    $('kpis').innerHTML = h;
    var hidden = P.rows.filter(function (r) { return !f.statuses[r.status]; });
    $('take').innerHTML = condText() + ' 공급 파이프라인은 <b>' + fmt(list.length) + '건 · ' + man(sum) + '만평</b>입니다. 공사중 <b>' + fmt(con.length + soon.length) + '건 · ' + man(sumA(con) + sumA(soon)) + '만평</b>' +
      (soon.length ? '(준공 임박 ' + soon.length + '건 포함)' : '') + ', 미착공 ' + fmt(wait.length) + '건 · ' + man(sumA(wait)) + '만평' + (done.length ? ', 최근 준공 ' + done.length + '건' : '') + '입니다.' +
      (hidden.length ? ' <span class="muted">숨긴 상태 ' + fmt(hidden.length) + '건(' + man(sumA(hidden)) + '만평)은 오른쪽 상태에서 켤 수 있습니다.</span>' : '');
    $('sumNote').textContent = '공급 파이프라인 · 건축HUB 인허가 기준(매월 갱신)';
  }

  function pipeInfo(r) {
    var P = S.data.pipe, G = function (n) { return g(P, r, n); };
    var h = '<button class="x" title="닫기">×</button><h3>' + esc(r.name) + '</h3>';
    h += '<div class="tags"><span class="pill" style="color:' + colorOf(r) + '">' + esc(r.status) + '</span>' + (has(G('건축구분')) ? '<span class="tag">' + esc(G('건축구분')) + '</span>' : '') + '<span class="tag">' + esc(stripNo(r.region)) + '</span></div><table>';
    h += row('연면적', r.area ? fmt(r.area) + '평' : '');
    h += row('허가', ymd(G('허가일')));
    h += row('착공', ymd(G('실착공일')) || (has(G('착공예정일')) ? ymd(G('착공예정일')) + ' (예정)' : ''));
    h += row(r.status === '최근 준공' ? '사용승인' : '예상준공', r.status === '최근 준공' ? ymd(G('사용승인일')) : r.due);
    h += row('메모', clean(G('메모')));
    return h + '</table><button class="go">세부 내용 보기 ↓</button>';
  }

  function pipeDetail(r) {
    var P = S.data.pipe, G = function (n) { return g(P, r, n); };
    var U = used(P, ['단계', '상태', '건물명', '소재지(지번)', '권역', '광역(특별)시·도', '시군구', '연면적(평)', '연면적(㎡)', '건축구분', '허가일', '착공예정일', '실착공일', '경과(개월)', '예상공기(개월)', '예상준공', '예상준공분기', '사용승인일', '인허가PK', '메모']);
    var h = '<div class="dhead"><h2>' + esc(r.name) + '</h2><span class="pill" style="color:' + colorOf(r) + '">' + esc(r.status) + '</span><span class="tag">' + esc(stripNo(r.region)) + '</span><span class="muted">시트 ' + r.r + '행</span></div>';
    h += dkpis([['연면적', r.area ? fmt(r.area) + '평' : ''], ['상태', r.status], ['허가', ymd(G('허가일'))], ['착공', ymd(G('실착공일'))], [r.status === '최근 준공' ? '사용승인' : '예상준공', r.status === '최근 준공' ? ymd(G('사용승인일')) : r.due]]);
    h += '<div class="dgrid">';
    h += card('기본 정보', kv([['단계', G('단계')], ['상태(시트)', G('상태')], ['지번 주소', G('소재지(지번)')], ['광역시·도', G('광역(특별)시·도')], ['시군구', G('시군구')], ['권역', stripNo(G('권역'))], ['건축구분', G('건축구분')], ['메모', G('메모')]]));
    h += card('규모', kv([['연면적', r.area ? fmt(r.area) + '평' : ''], ['연면적(㎡)', has(G('연면적(㎡)')) ? G('연면적(㎡)') + '㎡' : '']]));
    h += card('일정', kv([['허가일', ymd(G('허가일'))], ['착공예정일', ymd(G('착공예정일'))], ['실착공일', ymd(G('실착공일'))], ['경과', has(G('경과(개월)')) ? G('경과(개월)') + '개월(착공 기준)' : ''], ['예상공기', has(G('예상공기(개월)')) ? G('예상공기(개월)') + '개월' : ''], ['예상준공', [G('예상준공'), G('예상준공분기')].filter(has).join(' · ')], ['사용승인일', ymd(G('사용승인일'))], ['인허가PK', G('인허가PK')]]));
    var more = rest(P, r, U);
    if (more) h += card('기타 항목', more);
    h += '</div>';
    h += related(r, 'centers', '이 위치의 물류센터 DB');
    h += related(r, 'deals', '이 위치의 거래사례');
    h += geoNote(r);
    return h;
  }

  /* ---------------- 탭 ---------------- */
  // 탭별 출처·조사방법(머리글 아래 한두 줄)
  var SRC = {
    centers: ['국토교통부 건축물대장·건축인허가(건축HUB) + 자체조사(소유자·거래 정보)',
      '수도권(서울·인천·경기)·천안과 영남권(부산·대구·울산·경북·경남)의 창고시설 중 동 연면적 6,611㎡(약 2,000평) 이상을 건축물대장으로 확인해 동별로 정리하고, 매월 인허가·사용승인 변경분을 반영합니다(영남권은 2026년 11월 추가). 층별 면적·상온/저온은 건축물대장 층별개요 기준입니다.'],
    deals: ['자체조사', '거래 건별로 수집·정리한 자료이며, 평가(원 색)는 내부 판단입니다. 주소가 확인되지 않은 거래는 지도에 표시되지 않습니다.'],
    pipe: ['국토교통부 건축인허가 API(건축HUB)',
      '{area}의 창고시설 중 연면적 6,612㎡(약 2,000평) 이상 인허가 건을 매월 조회해 허가·착공·사용승인 단계로 나눕니다. 예상 준공 = 실착공일 + 규모별 평균 공사기간(13·19·25개월).'],
    wh: ['행정안전부 인허가 데이터(물류창고업 등록)',
      '영업 중이고 등록면적이 있는 사업장만, 중복 등록은 빼고 집계합니다. 업체는 사업장명으로 분류합니다. 등록면적은 보관시설 면적이라 건물 연면적과 다르며, 다른 법령으로 등록한 저온 시설 등은 빠질 수 있습니다.']
  };
  function setSrc(tab) {
    var el = $('srcNote'), t = SRC[tab];
    if (!el) {
      var hm = document.querySelector('.head-main');
      if (!hm) return;
      el = document.createElement('p'); el.id = 'srcNote'; el.className = 'srcnote'; hm.appendChild(el);
    }
    var m = t ? t[1] : '';
    if (tab === 'pipe') {   // 영남권 파이프라인은 DB 쪽 조회가 끝나 시트에 들어오면 자동으로 문구에 포함
      var P = S.data && S.data.pipe, yn = P && P.rows && P.rows.some(function (r) { return /^(8|9)\./.test(r.region || ''); });
      m = m.replace('{area}', yn ? '수도권·천안·영남권' : '수도권·천안');
    }
    el.innerHTML = t ? '<b>출처</b> ' + esc(t[0]) + '<span class="dot-sep">·</span><b>조사방법</b> ' + esc(m) : '';
  }

  function switchTab(tab) {
    if (tab === 'mkt') { showMkt(true); return; }
    if (S.view === 'mkt') showMkt(false);
    S.tab = tab;
    setSrc(tab);
    clearSearchPin();
    $('mapLabel').textContent = tab === 'centers' ? '센터 위치' : tab === 'wh' ? '물류창고업 등록 센터 위치' : tab === 'pipe' ? '공급 파이프라인 위치' : '거래사례 위치';
    $('mapNote').textContent = (tab === 'centers' ? '원 색 = 권역 · 크기 = 연면적 · 기본은 1만평 이상만 표시' : tab === 'wh' ? '원 색 = 업체(등록면적 상위 8곳) · 회색 = 그 외 · 연회색 = 미분류' : tab === 'pipe' ? '원 색 = 상태 · 크기 = 연면적 · 지연·장기미착공은 기본 숨김' : '원 색 = 평가(시트 셀 색) · 크기 = 연면적') + ' · 지도 우클릭(모바일은 길게 누르기) = 그 위치 주소';
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === tab); });
    if (!S.data) return;
    if (tab === 'wh' && !S.data.wh) { $('whCharts').hidden = true; whLoad(); return; }
    if (tab === 'pipe' && !S.data.pipe) { $('whCharts').hidden = true; pipeLoad(); return; }
    renderFilters();
    draw();
    if (S.sel[tab]) renderDetail(S.sel[tab]);
    else $('detail').innerHTML = '<p class="empty">지도에서 원을 클릭하면 세부 내용이 여기에 표시됩니다.</p>';
  }

  /* ---------------- 상세 ---------------- */
  function kv(pairs) {
    var h = '';
    pairs.forEach(function (p) { if (has(p[1])) h += '<div class="k">' + esc(p[0]) + '</div><div class="v">' + esc(p[1]) + '</div>'; });
    return h ? '<div class="kv">' + h + '</div>' : '';
  }
  function dkpis(pairs) {
    var h = '';
    pairs.forEach(function (p) { if (has(p[1])) h += '<div><span>' + esc(p[0]) + '</span><b>' + esc(p[1]) + '</b></div>'; });
    return h ? '<div class="dkpis">' + h + '</div>' : '';
  }
  function card(title, body) { return body ? '<div class="box"><h4>' + esc(title) + '</h4>' + body + '</div>' : ''; }

  function renderDetail(r) {
    var el = $('detail');
    var h = '';
    if (r.kind === 'centers') h = centerDetail(r); else if (r.kind === 'wh') h = whDetail(r); else if (r.kind === 'pipe') h = pipeDetail(r); else h = dealDetail(r);
    el.innerHTML = h + '<div id="cmtWrap">' + commentBox(r) + '</div>';
    S.detailR = r;
    bindComment(r);
    el.querySelectorAll('[data-jump]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = b.getAttribute('data-jump').split(':');
        var target = S.data[p[0]].rows.filter(function (x) { return x.id === p[1]; })[0];
        if (!target) return;
        if (S.tab !== p[0]) switchTab(p[0]);
        if (filtered().indexOf(target) < 0) { resetFiltersFor(p[0]); renderFilters(); draw(); }
        select(target, true);
        $('map').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });
  }

  /* ---------------- 코멘트(세부내용 맨 아래) ----------------
     오류·수정 필요사항을 남기면 서버(cmt=1)가 별도 시트 '물류지도 코멘트'에 한 줄씩 쌓음 → 나중에 시트에서 모아 검토·반영(상태 열)
     대상 키: 센터 = 건축물대장PK(없으면 시트 행), 거래사례 = 시트 행, 파이프라인 = 인허가PK(없으면 행), 창고업 = 사업장명|주소 */
  var TAB_NAME = { centers: '물류센터 DB', deals: '거래사례', pipe: '공급 파이프라인', wh: '물류창고업 등록' };
  function apiUrl(q) { return CFG.apiUrl + (CFG.apiUrl.indexOf('?') >= 0 ? '&' : '?') + q + '&k=' + encodeURIComponent(S.pw || '') + '&t=' + Date.now(); }
  function loadComments() {
    fetch(apiUrl('cmts=1')).then(function (res) { return res.json(); }).then(function (d) {
      if (!d || !d.ok) return;
      S.cmts = d.rows || [];
      if (S.detailR && $('cmtWrap')) { $('cmtWrap').innerHTML = commentBox(S.detailR); bindComment(S.detailR); }
    }).catch(function () { });
  }
  function itemKey(r) {
    var pk = '';
    if (r.kind === 'centers') pk = clean(g(S.data.centers, r, '건축물대장PK'));
    else if (r.kind === 'pipe' && S.data.pipe) pk = clean(g(S.data.pipe, r, '인허가PK'));
    if (pk) return 'pk:' + pk;
    if (r.kind === 'wh') return 'wh:' + String(r.name || '').slice(0, 40) + '|' + String(r.addr || '').slice(0, 60);
    return 'row:' + r.r;
  }
  function itemAddr(r) {
    if (r.kind === 'centers') return r.jibun || clean(g(S.data.centers, r, '소재지(도로명)'));
    if (r.kind === 'deals') return clean(g(S.data.deals, r, '주소'));
    if (r.kind === 'pipe' && S.data.pipe) return clean(g(S.data.pipe, r, '소재지(지번)'));
    return r.addr || '';
  }
  function commentsFor(r) {
    var tab = TAB_NAME[r.kind], key = itemKey(r);
    return (S.cmts || []).filter(function (c) {
      return c.tab === tab && (c.key === key || (c.key.indexOf('row:') === 0 && key.indexOf('row:') === 0 && c.name === r.name));
    });
  }
  function commentBox(r) {
    var list = commentsFor(r);
    var h = '<div class="box mt cmtbox"><h4>코멘트' + (list.length ? ' <span class="muted">· ' + list.length + '건</span>' : '') +
      '<span class="cmthint">오류·수정 필요사항을 남겨 두면 시트에 모아 두었다가 한꺼번에 검토합니다</span></h4>';
    if (list.length) {
      h += '<div class="cmtlist">';
      list.slice().reverse().forEach(function (c) {
        var st = c.st || '미반영';
        h += '<div class="cmt"><div class="cmthead"><span class="cst cst-' + (st === '반영' ? 'done' : st === '미반영' ? 'open' : 'hold') + '">' + esc(st) + '</span><span class="muted">' + esc(c.at) + (c.who ? ' · ' + esc(c.who) : '') + ' · #' + esc(String(c.no)) + '</span></div>' +
          '<div class="cmttext">' + esc(c.text).replace(/\n/g, '<br>') + '</div>' + (c.memo ? '<div class="cmtmemo">처리: ' + esc(c.memo) + '</div>' : '') + '</div>';
      });
      h += '</div>';
    }
    h += '<div class="cmtform"><textarea id="cmtText" maxlength="500" rows="2" placeholder="예) 연면적이 실제와 다름(실제 약 3.2만평) / 소유자가 ○○로 바뀜 / 위치가 한 블록 옆"></textarea>' +
      '<div class="cmtrow"><input id="cmtWho" maxlength="20" placeholder="작성자(선택)" value="' + esc(loadStore('lmap_who') || '') + '"><span class="muted" id="cmtMsg"></span><button type="button" id="cmtSend">남기기</button></div></div></div>';
    return h;
  }
  function bindComment(r) {
    var btn = $('cmtSend');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var text = ($('cmtText').value || '').trim(), who = ($('cmtWho').value || '').trim();
      if (!text) { $('cmtMsg').textContent = '내용을 적어 주세요'; return; }
      store('lmap_who', who || null);
      btn.disabled = true; $('cmtMsg').textContent = '저장 중…';
      var q = 'cmt=1&tab=' + encodeURIComponent(TAB_NAME[r.kind]) + '&name=' + encodeURIComponent(String(r.name || '').slice(0, 120)) + '&row=' + encodeURIComponent(r.r || '') +
        '&key=' + encodeURIComponent(itemKey(r)) + '&addr=' + encodeURIComponent(String(itemAddr(r)).slice(0, 150)) + '&who=' + encodeURIComponent(who) + '&dev=' + devId() + '&text=' + encodeURIComponent(text);
      fetch(apiUrl(q)).then(function (res) { return res.json(); }).then(function (d) {
        if (!d || !d.ok) throw new Error((d && d.message) || '저장 실패');
        (S.cmts = S.cmts || []).push(d.c);
        if (S.detailR === r && $('cmtWrap')) { $('cmtWrap').innerHTML = commentBox(r); bindComment(r); $('cmtMsg').textContent = '저장했습니다'; }
      }).catch(function (e) { btn.disabled = false; $('cmtMsg').textContent = '저장하지 못했습니다 — ' + (e && e.message || '네트워크 오류'); });
    });
  }

  function resetFiltersFor(tab) {
    var f = S.f[tab];
    f.min = null; f.max = null; f.q = '';
    ['regions', 'grades', 'years', 'types', 'groups', 'statuses'].forEach(function (k) { if (f[k]) Object.keys(f[k]).forEach(function (x) { f[k][x] = true; }); });
  }

  function used(set, names) { var u = {}; names.forEach(function (n) { u[n] = 1; }); return u; }

  function rest(set, r, usedMap) {
    var pairs = [];
    set.headers.forEach(function (hname, i) {
      if (usedMap[hname]) return;
      var v = r.v[i];
      if (has(v)) pairs.push([hname, v]);
    });
    return kv(pairs);
  }

  function centerDetail(r) {
    var C = S.data.centers;
    var G = function (n) { return g(C, r, n); };
    var U = used(C, ['상태', '건물명', '매도인(or 시행자)', '현 소유자', '연면적(평)', '용도', '거래가격(억원)', '평단가', 'Cap.', '최근 거래시점', '비고', '준공일', '권역', '광역(특별)시·도', '시군', '구읍면', '동리', '본번', '부번', '대지면적(평)', '건축면적(평)', '2만평이상 flag', '연면적(평range)', '건폐율(%)', '용적률(%)', '건축구조', '주용도', '지상층', '지하층', '인허가일', '착공일', '건축연령', '준공연도', '준공분기', '준공월', '멸실일자', '멸실연도', '소재지(지번)', '소재지(도로명)']);
    var h = '<div class="dhead"><h2>' + esc(r.name) + '</h2><span class="pill" style="color:' + colorOf(r) + '">' + esc(stripNo(r.region)) + '</span>' + (has(G('용도')) ? '<span class="tag">' + esc(G('용도')) + '</span>' : '') + '<span class="muted">시트 ' + r.r + '행</span></div>';
    h += dkpis([['연면적', r.area ? fmt(r.area) + '평' : ''], ['준공', ymd(G('준공일'))], ['현 소유자', G('현 소유자')], ['최근 거래가', has(G('거래가격(억원)')) ? G('거래가격(억원)') + '억' : ''], ['평단가', has(G('평단가')) && G('평단가') !== '0' ? G('평단가') + '만' : ''], ['Cap.', G('Cap.')]]);
    h += '<div class="dgrid">';
    h += card('기본 정보', kv([['상태', stripNo(G('상태'))], ['도로명 주소', G('소재지(도로명)')], ['지번 주소', r.jibun], ['현 소유자', G('현 소유자')], ['매도인/시행자', G('매도인(or 시행자)')], ['용도', G('용도')], ['비고', G('비고')]]));
    h += card('규모·건축', kv([['연면적', r.area ? fmt(r.area) + '평' : ''], ['대지면적', has(G('대지면적(평)')) ? G('대지면적(평)') + '평' : ''], ['건축면적', has(G('건축면적(평)')) ? G('건축면적(평)') + '평' : ''], ['건폐율', has(G('건폐율(%)')) ? G('건폐율(%)') + '%' : ''], ['용적률', has(G('용적률(%)')) ? G('용적률(%)') + '%' : ''], ['층수', [has(G('지상층')) ? '지상 ' + G('지상층') : '', has(G('지하층')) ? '지하 ' + G('지하층') : ''].filter(Boolean).join(' / ')], ['구조', G('건축구조')], ['주용도', G('주용도')]]));
    h += card('일정', kv([['인허가', ymd(G('인허가일'))], ['착공', ymd(G('착공일'))], ['준공', ymd(G('준공일'))], ['건축연령', G('건축연령')]]));
    var dbDeal = kv([['최근 거래', G('최근 거래시점')], ['거래가격', has(G('거래가격(억원)')) ? G('거래가격(억원)') + '억원' : ''], ['평단가', has(G('평단가')) ? G('평단가') + '만원' : ''], ['Cap.', G('Cap.')]]);
    var dl = dealsOf(r);
    h += card('거래 정보', (dl.length ? dealMini(dl) : '') + dbDeal || '<p class="placeholder">거래사례에 이 센터의 거래가 없습니다.</p>');
    var pfd = dl.filter(function (d) { return pfTag(d); })[0];
    if (pfd) h += pfBox(pfd, r);
    var more = rest(C, r, U);
    if (more) h += card('기타 항목', more);
    h += '</div>';

    h += floorBox(r);
    if (r.kids && r.kids.length) {
      h += '<div class="box mt"><h4>단지 내 동</h4><table class="subtable"><tr><th>건물명</th><th>연면적(평)</th><th>준공일</th><th>지번</th></tr>';
      r.kids.forEach(function (v) {
        var kr = { v: v };
        h += '<tr><td>' + esc(g(C, kr, '건물명')) + '</td><td>' + esc(g(C, kr, '연면적(평)')) + '</td><td>' + esc(ymd(g(C, kr, '준공일'))) + '</td><td>' + esc([g(C, kr, '동리'), g(C, kr, '본번')].join(' ')) + '</td></tr>';
      });
      h += '</table></div>';
    }

    h += related(r, 'deals', '이 위치의 거래사례');
    h += '<div class="box mt"><h4>렌트롤</h4><p class="placeholder">준비 중 — 시트에 렌트롤 탭이 추가되면 임차인·면적·만기 등이 여기에 표시됩니다.</p></div>';
    h += geoNote(r);
    return h;
  }

  function dealDetail(r) {
    var D = S.data.deals;
    var G = function (n) { return g(D, r, n); };
    var U = used(D, ['거래사례 불포함', 'No', '프로젝트', '거래시기', '거래유형', '대지면적(평)', '연면적(평)', '건폐율', '용적률', '사용승인일자', '상/저온', '주소', '매매가(억원)', '평단가(만원)', 'Cap.rate', '매도자', '매수자', '투자자', '주요 임차인', '비고', '인접도로', '태양광']);
    var h = '<div class="dhead"><h2>' + esc(r.name) + '</h2><span class="pill" style="color:' + colorOf(r) + '">' + esc(r.grade) + '</span><span class="tag">' + esc(r.type) + '</span><span class="muted">시트 ' + r.r + '행</span></div>';
    h += dkpis([['거래시기', G('거래시기')], ['매매가', has(G('매매가(억원)')) ? G('매매가(억원)') + '억' : ''], ['평단가', has(G('평단가(만원)')) ? G('평단가(만원)') + '만' : ''], ['Cap.', G('Cap.rate')], ['연면적', r.area ? fmt(r.area) + '평' : ''], ['매수자', G('매수자')]]);
    if (pfTag(r)) h += pfBox(r);
    h += '<div class="dgrid">';
    h += card('거래 개요', kv([['거래시기', G('거래시기')], ['거래유형', G('거래유형')], ['매매가', has(G('매매가(억원)')) ? G('매매가(억원)') + '억원' : ''], ['평단가', has(G('평단가(만원)')) ? G('평단가(만원)') + '만원' : ''], ['Cap.rate', G('Cap.rate')], ['거래사례 불포함', has(G('거래사례 불포함')) ? '예' : '']]));
    h += card('거래 당사자', kv([['매도자', G('매도자')], ['매수자', G('매수자')], ['투자자', G('투자자')]]));
    h += card('자산', kv([['주소', G('주소')], ['연면적', r.area ? fmt(r.area) + '평' : ''], ['대지면적', has(G('대지면적(평)')) ? G('대지면적(평)') + '평' : ''], ['건폐율', G('건폐율')], ['용적률', G('용적률')], ['사용승인', ymd(G('사용승인일자'))], ['상/저온', G('상/저온')], ['인접도로', G('인접도로')], ['태양광', G('태양광')]]));
    h += card('임차·비고', kv([['주요 임차인', G('주요 임차인')], ['비고', G('비고')]]));
    var more = rest(D, r, U);
    if (more) h += card('기타 항목', more);
    h += '</div>';
    h += related(r, 'centers', '이 위치의 DB 센터');
    h += geoNote(r);
    return h;
  }

  /* ---------------- 센터 ↔ 거래사례 연결(센터 상세 '거래 정보') ----------------
     1) 지번이 같고(거래 주소의 '동·리 + 번지', 쉼표로 이어진 여러 번지 포함) 연면적이 1/3~3배 안이면  2) 100m 안 + 연면적이 비슷하면(0.7~1.4배, 거래 면적 없으면 60m)
     3) 이름이 겹치고(공백·'물류센터' 등 빼고 3글자 이상) 2km 안이면 같은 자산으로 봄 */
  function lotKeys(addr) {
    var out = [], dong = '', san = '';
    String(addr || '').replace(/\([^)]*\)/g, ' ').replace(/번지/g, ' ').replace(/외(\s|,|$)/g, ' ').split(/[\s,·/]+/).forEach(function (t) {
      if (!t) return;
      if (t === '산') { san = '산'; return; }
      if (/^[가-힣0-9]+(동|리|가)$/.test(t) && !/^\d+$/.test(t)) { dong = t; san = ''; return; }
      var m = /^(산?\d+(-\d+)?)$/.exec(t);
      if (m && dong) { out.push(dong + ' ' + san + m[1].replace(/-0$/, '')); san = ''; }
      else if (!m) { if (/(로|길|시|군|구|읍|면|도)$/.test(t)) dong = /(읍|면)$/.test(t) ? dong : ''; }
    });
    return out;
  }
  function centerLotKeys(r) {
    if (r._lk) return r._lk;
    var C = S.data.centers, ks = {};
    [r.v].concat(r.kids || []).forEach(function (v) {
      var x = { v: v }, dong = clean(g(C, x, '동리')) || clean(g(C, x, '구읍면')).split(' ').pop(), bon = clean(g(C, x, '본번')), bu = clean(g(C, x, '부번'));
      if (dong && bon && bon !== '0') ks[dong + ' ' + bon + (bu && bu !== '0' ? '-' + bu : '')] = 1;
      lotKeys(g(C, x, '소재지(지번)')).forEach(function (k) { ks[k] = 1; });
    });
    return (r._lk = ks);
  }
  function coreNm(n) { return String(n || '').replace(/\s+/g, '').replace(/\(.*?\)/g, '').replace(/(물류센터|물류창고|로지스틱스센터|로지스틱스파크|로지스틱스|물류단지|센터|창고|물류)/g, '').toLowerCase(); }
  function dealsOf(r) {
    var D = S.data.deals;
    if (!D || !D.rows) return [];
    var C = S.data.centers, ck = centerLotKeys(r), tot = r.area, cn = coreNm(r.name);
    (r.kids || []).forEach(function (v) { tot += num(g(C, { v: v }, '연면적(평)')) || 0; });
    var out = D.rows.filter(function (d) {
      if (!d._lk) d._lk = lotKeys(g(D, d, '주소'));
      var ratio = d.area ? d.area / Math.max(tot, 1) : 1;
      if (d._lk.some(function (k) { return ck[k]; }) && ratio >= 0.33 && ratio <= 3) return true;   // 같은 번지에 다른 건물이 여럿인 경우 면적이 너무 다르면 제외
      if (!hasXY(r) || !hasXY(d)) return false;
      var m = dist(r, d);
      if (m <= 100 && (d.area ? d.area / Math.max(tot, 1) >= 0.7 && d.area / Math.max(tot, 1) <= 1.4 : m <= 60)) return true;
      var dn = coreNm(d.name);
      return m <= 2000 && cn.length >= 3 && dn.length >= 3 && (dn.indexOf(cn) >= 0 || cn.indexOf(dn) >= 0);
    });
    var key = function (d) { return d.when === '진행중' ? '9999' : (d.year || '0000') + String(d.when || ''); };
    return out.sort(function (a, b) { return key(b).localeCompare(key(a)); });
  }
  /* ---------------- 포트폴리오 거래 ----------------
     거래사례 '비고' 앞에 [포트폴리오: 이름] 표시가 있는 행끼리 한 거래로 묶음(같은 이름 + 같은 거래시기).
     센터 상세·거래 상세에 묶인 자산 목록·합계·거래 개요를 보여 주고, 자산 이름을 누르면 그 센터(없으면 그 거래)로 이동 */
  var PF_RE = /\[\s*포트폴리오\s*[:：]\s*([^\]]+)\]/;
  function pfTag(d) {
    if (!d || d._pf === undefined) { var m = PF_RE.exec(String(g(S.data.deals, d, '비고') || '')); d._pf = m ? m[1].trim() : ''; }
    return d._pf;
  }
  function pfRows(d) {
    var tag = pfTag(d);
    return S.data.deals.rows.filter(function (x) { return pfTag(x) === tag && String(x.when || '') === String(d.when || ''); });
  }
  function centerOfDeal(d) {
    var C = S.data.centers;
    if (!C || !C.rows) return null;
    if (d._pfc !== undefined) return d._pfc;
    if (!d._lk) d._lk = lotKeys(g(S.data.deals, d, '주소'));
    var best = null, bd = 9;
    C.rows.forEach(function (c) {
      if (c.demolished) return;
      var ck = centerLotKeys(c);
      if (!d._lk.some(function (k) { return ck[k]; })) return;
      var tot = c.area;
      (c.kids || []).forEach(function (v) { tot += num(g(C, { v: v }, '연면적(평)')) || 0; });
      var diff = d.area ? Math.abs(Math.log(d.area / Math.max(tot, 1))) : 0;
      if (diff < bd) { bd = diff; best = c; }
    });
    return (d._pfc = best && bd <= Math.log(3) ? best : null);
  }
  function pfBox(d, here) {
    var D = S.data.deals, rows = pfRows(d), tot = 0, price = 0;
    rows.forEach(function (x) { tot += x.area || 0; price += num(g(D, x, '매매가(억원)')) || 0; });
    var note = clean(String(g(D, d, '비고') || '').replace(PF_RE, ''));
    var m = /총\s*([\d,]+)\s*억/.exec(note);
    var total = price > 0 ? fmt(price) + '억' : (m ? m[1] + '억' : '');
    var h = '<div class="box mt pfbox"><h4>포트폴리오 거래 · ' + esc(pfTag(d)) + '</h4>';
    h += '<p class="pfsum">' + [esc(d.when || ''), esc(clean(g(D, d, '매도자')) || '') + ' → ' + esc(clean(g(D, d, '매수자')) || ''), rows.length + '개 자산', tot ? '연면적 합 ' + fmt(Math.round(tot)) + '평' : '', total ? '총 ' + esc(total) : ''].filter(Boolean).join(' · ') + '</p>';
    h += '<table class="subtable"><thead><tr><th>자산</th><th>연면적(평)</th><th>위치</th><th></th></tr></thead><tbody>';
    rows.forEach(function (x) {
      var c = centerOfDeal(x), self = here ? c === here : x === d;
      var loc = String(g(D, x, '주소') || '').replace(/^(서울특별시|경기도|인천광역시|부산광역시|대구광역시|울산광역시|충청남도|경상남도|경상북도)\s*/, '');
      h += '<tr' + (self ? ' class="pfself"' : '') + '><td>' + (c && !(here && self)
          ? '<button class="linkbtn" data-jump="centers:' + c.id + '" title="물류센터 DB의 이 센터 보기">' + esc(x.name) + '</button>'
          : '<b>' + esc(x.name) + '</b>') + (self ? ' <span class="muted">(지금 보는 곳)</span>' : '') + '</td><td>' + (x.area ? fmt(Math.round(x.area)) : '') + '</td><td class="muted">' + esc(loc) + '</td>' +
        '<td>' + (x !== d || here ? '<button class="linkbtn" data-jump="deals:' + x.id + '" title="거래사례 보기">거래</button>' : '') + '</td></tr>';
    });
    h += '</tbody></table>';
    if (note) h += '<p class="muted pfnote">' + esc(note) + '</p>';
    return h + '</div>';
  }
  function dealMini(list) {
    var D = S.data.deals;
    var h = '<table class="subtable dealmini"><thead><tr><th>시점</th><th>매도인</th><th>매수인</th></tr></thead><tbody>';
    list.slice(0, 8).forEach(function (d) {
      var inv = clean(g(D, d, '투자자')), buy = clean(g(D, d, '매수자'));
      h += '<tr><td><button class="linkbtn" data-jump="deals:' + d.id + '" title="' + esc(d.name) + ' 거래 보기">' + esc(d.when || '-') + '</button></td><td>' + esc(clean(g(D, d, '매도자')) || '-') + '</td><td>' + esc(buy || '-') +
        (inv && inv !== '-' && inv !== buy ? ' <span class="muted">(' + esc(inv) + ')</span>' : '') + '</td></tr>';
    });
    h += '</tbody></table>';
    if (list.length > 8) h += '<p class="muted" style="margin:4px 0 0">외 ' + (list.length - 8) + '건</p>';
    return h + '<p class="muted dmnote">거래사례 기준 · 시점을 누르면 그 거래로 이동</p>';
  }

  function related(r, otherKind, title) {
    if (!hasXY(r)) return '';
    var near = S.data[otherKind].rows.filter(function (x) { return hasXY(x) && !x.demolished && dist(r, x) <= 400; })
      .sort(function (a, b) { return dist(r, a) - dist(r, b); }).slice(0, 8);
    if (!near.length) return '';
    var h = '<div class="box mt"><h4>' + esc(title) + ' (반경 400m)</h4><table class="subtable">';
    near.forEach(function (x) {
      var info = otherKind === 'deals'
        ? [x.when, x.grade, has(g(S.data.deals, x, '매매가(억원)')) ? g(S.data.deals, x, '매매가(억원)') + '억' : '', g(S.data.deals, x, '매수자')].filter(has).join(' · ')
        : [fmt(x.area) + '평', x.owner, ymd(x.done)].filter(has).join(' · ');
      h += '<tr><td><button class="linkbtn" data-jump="' + otherKind + ':' + x.id + '">' + esc(x.name) + '</button></td><td>' + esc(info) + '</td><td class="muted">' + Math.round(dist(r, x)) + 'm</td></tr>';
    });
    return h + '</table></div>';
  }

  function geoNote(r) {
    var src = r.geo === 'manual' ? '직접 입력' : r.geo === 'kakao' ? '카카오 주소검색' : r.geo === 'google' ? '구글 지오코딩' : '';
    return '<p class="geo">' + (hasXY(r) ? '좌표: ' + esc(src) + ' · 위치가 틀리면 시트의 숨김 탭 "_좌표캐시"에서 위도·경도를 고치고 출처를 manual로 적으세요.' : '좌표 없음 — 주소: ' + esc(r.addr || '(없음)') + '. "_좌표캐시" 탭에 위도·경도를 직접 넣으면 지도에 표시됩니다.') + '</p>';
  }

  /* ---------------- 목록 ---------------- */
  var COLS = {
    centers: [
      ['건물명', function (r) { return r.name; }, 'name'],
      ['연면적(평)', function (r) { return fmt(r.area); }, 'area', 'r'],
      ['최대층(평)', function (r) { return r.rep ? fmt(r.rep) + (r.lp ? ' LP' : '') : ''; }, 'rep', 'r'],
      ['권역', function (r) { return stripNo(r.region); }, 'region', '', true],
      ['현 소유자', function (r) { return r.owner; }, 'owner'],
      ['준공', function (r) { return ymd(r.done); }, 'done'],
      ['최근 거래', function (r) { var C = S.data.centers; return [clean(g(C, r, '최근 거래시점')), has(g(C, r, '거래가격(억원)')) ? g(C, r, '거래가격(억원)') + '억' : ''].filter(Boolean).join(' '); }, null],
      ['지도', function (r) { return hasXY(r) ? '' : '좌표없음'; }, null, 'dim']
    ],
    pipe: [
      ['건물명', function (r) { return r.name; }, 'name'],
      ['상태', function (r) { return r.status; }, 'statusIx', '', true],
      ['연면적(평)', function (r) { return r.area ? fmt(r.area) : ''; }, 'area', 'r'],
      ['시군구', function (r) { return r.sgg; }, 'sgg'],
      ['허가', function (r) { return ymd(g(S.data.pipe, r, '허가일')); }, 'permit'],
      ['착공', function (r) { return ymd(g(S.data.pipe, r, '실착공일')); }, 'start'],
      ['예상준공', function (r) { return r.due; }, 'dueSort'],
      ['지도', function (r) { return hasXY(r) ? '' : '좌표없음'; }, null, 'dim']
    ],
    wh: [
      ['사업장명', function (r) { return r.name; }, 'name'],
      ['업체(그룹)', function (r) { return r.group; }, 'group', '', true],
      ['시도', function (r) { return r.sido; }, 'sido'],
      ['등록면적(평)', function (r) { return fmt(r.area); }, 'area', 'r'],
      ['상온(평)', function (r) { return fmt(r.gen); }, 'gen', 'r'],
      ['저온(평)', function (r) { return r.cold ? fmt(r.cold) : ''; }, 'cold', 'r'],
      ['인허가일', function (r) { return r.lic; }, 'lic'],
      ['지도', function (r) { return hasXY(r) ? '' : '좌표없음'; }, null, 'dim']
    ],
    deals: [
      ['프로젝트', function (r) { return r.name; }, 'name'],
      ['거래시기', function (r) { return r.when; }, 'when'],
      ['평가', function (r) { return r.grade; }, 'grade', '', true],
      ['구분', function (r) { return r.type; }, 'type'],
      ['연면적(평)', function (r) { return r.area ? fmt(r.area) : ''; }, 'area', 'r'],
      ['매매가(억)', function (r) { return clean(g(S.data.deals, r, '매매가(억원)')); }, 'price', 'r'],
      ['평단가(만)', function (r) { return clean(g(S.data.deals, r, '평단가(만원)')); }, null, 'r'],
      ['Cap', function (r) { return clean(g(S.data.deals, r, 'Cap.rate')); }, null],
      ['매수자', function (r) { return clean(g(S.data.deals, r, '매수자')); }, null],
      ['지도', function (r) { return hasXY(r) ? '' : '좌표없음'; }, null, 'dim']
    ]
  };

  function sortKey(r, key) {
    if (key === 'when') return r.year === '진행중' ? '9999' + r.r : (r.year + (r.when || '')).replace(/[^0-9Q.]/g, '') + String(9999 - r.r);
    var v = r[key];
    return v == null ? '' : v;
  }

  function renderList(list) {
    var f = S.f[S.tab], cols = COLS[S.tab];
    var arr = list.slice().sort(function (a, b) {
      var x = sortKey(a, f.sort), y = sortKey(b, f.sort);
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * f.dir;
      return String(x).localeCompare(String(y), 'ko') * f.dir;
    });
    $('listTitle').textContent = S.tab === 'centers' ? '센터 목록' : S.tab === 'wh' ? '물류창고업 등록 센터 목록' : S.tab === 'pipe' ? '공급 파이프라인 목록' : '거래사례 목록';
    $('listInfo').textContent = '필터 결과 ' + fmt(arr.length) + (S.tab === 'deals' ? '건' : '곳') + ' · 제목을 누르면 정렬, 행을 누르면 지도에서 위치를 보여줍니다';
    var h = '<thead><tr>';
    cols.forEach(function (c) { h += '<th class="' + (c[3] || '') + '"' + (c[2] ? ' data-sort="' + c[2] + '"' : '') + '>' + esc(c[0]) + (f.sort === c[2] ? (f.dir < 0 ? ' ▼' : ' ▲') : '') + '</th>'; });
    h += '</tr></thead><tbody>';
    arr.slice(0, S.limit).forEach(function (r) {
      h += '<tr data-id="' + r.id + '"' + (S.sel[S.tab] === r ? ' class="sel"' : '') + '>';
      cols.forEach(function (c) { h += '<td class="' + (c[3] || '') + '">' + (c[4] ? '<span class="sw" style="background:' + colorOf(r) + '"></span>' : '') + esc(c[1](r)) + '</td>'; });
      h += '</tr>';
    });
    h += '</tbody>';
    var t = $('table');
    t.innerHTML = h;
    $('more').hidden = arr.length <= S.limit;
    var byId = {};
    arr.forEach(function (r) { byId[r.id] = r; });
    t.querySelectorAll('tbody tr').forEach(function (tr) {
      tr.addEventListener('click', function () {
        select(byId[tr.getAttribute('data-id')], true);
        $('map').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });
    t.querySelectorAll('th[data-sort]').forEach(function (th) {
      th.addEventListener('click', function () {
        var k = th.getAttribute('data-sort');
        if (f.sort === k) f.dir = -f.dir; else { f.sort = k; f.dir = (k === 'area' || k === 'price' || k === 'when' || k === 'rep') ? -1 : 1; }
        renderList(list);
      });
    });
  }

  function markListRow(r) {
    document.querySelectorAll('#table tbody tr').forEach(function (tr) { tr.classList.toggle('sel', tr.getAttribute('data-id') === r.id); });
  }

  /* ---------------- 기사 ---------------- */
  var NEWS_CATS = ['전체', '거래·투자', '개발·인허가', '임대·시장'];
  function renderNews(items, cat) {
    cat = cat || '전체';
    var el = $('news');
    if (!items.length) { el.innerHTML = '<p class="empty">표시할 기사가 없습니다. (구글 뉴스 응답 없음 — 잠시 후 다시 확인)</p>'; return; }
    var list = items.filter(function (n) { return cat === '전체' || n.cat === cat; });
    var cnt = {};
    items.forEach(function (n) { cnt[n.cat] = (cnt[n.cat] || 0) + 1; });
    var h = '<div class="card-head"><div class="seg">';
    NEWS_CATS.forEach(function (c) { h += '<button class="' + (c === cat ? 'on' : '') + '" data-ncat="' + esc(c) + '">' + esc(c) + ' <span class="mono">' + (c === '전체' ? items.length : (cnt[c] || 0)) + '</span></button>'; });
    h += '</div><span class="count">물류센터 매각·매입·개발·임대 키워드</span></div><div class="news-list">';
    list.forEach(function (n) {
      var safe = /^https?:\/\//.test(n.link || '') ? n.link : '#';
      h += '<a class="nitem" href="' + esc(safe) + '" target="_blank" rel="noopener noreferrer"><span class="nd">\'' + esc(n.date) + '</span><span class="nt"><b>' + esc(n.title) + '</b><small>' + esc(n.src) + (cat === '전체' ? '<span class="tag">' + esc(n.cat) + '</span>' : '') + '</small></span></a>';
    });
    el.innerHTML = h + '</div>';
    el.querySelectorAll('[data-ncat]').forEach(function (b) { b.addEventListener('click', function () { renderNews(items, b.getAttribute('data-ncat')); }); });
  }


  /* ---------------- 거래사례 탭 상단: 연도별 거래규모·건수 + 상위 10개 매수자 (2026-12-19) ----------------
     거래 단위: 포트폴리오(비고 [포트폴리오: 이름] + 같은 거래시기)는 1건으로 묶고, 행별 매매가가 없으면 비고 '총 N억'을 씀.
     연도 그래프는 기간(거래시기) 필터만 빼고 나머지 조건을 적용(전체 연도 흐름), 매수자 표는 지금 조건 그대로. 진행중 딜은 제외 */
  var DC = { sort: loadStore('lmap_dcsort') || 'amt' };
  function dealUnits(rows) {
    var D = S.data.deals, by = {}, out = [];
    rows.forEach(function (r) {
      if (r.year === '진행중' || !/^\d{4}$/.test(String(r.year))) return;
      var tag = pfTag(r), key = tag ? 'pf:' + tag + '|' + r.when : 'r' + r.r;
      var u = by[key];
      if (!u) { u = by[key] = { year: r.year, n: 0, amt: 0, area: 0, buyer: clean(g(D, r, '매수자')), pf: tag, note: String(g(D, r, '비고') || '') }; out.push(u); }
      u.n++; u.area += r.area || 0; u.amt += r.price || 0;
    });
    out.forEach(function (u) {
      if (u.pf && !u.amt) { var m = /총\s*([\d,.]+)\s*억/.exec(u.note); if (m) u.amt = num(m[1]) || 0; }
    });
    return out;
  }
  function eok(v) { return v >= 10000 ? (v / 10000).toFixed(v >= 100000 ? 1 : 2) + '조원' : fmt(v) + '억원'; }

  function dealCharts() {
    var el = $('dealCharts'), D = S.data && S.data.deals;
    if (!el || !D) return;
    var f = S.f.deals;
    // 1) 연도별(기간 필터 제외)
    var units = dealUnits(filtered('years')), yr = {};
    units.forEach(function (u) {
      var y = yr[u.year] || (yr[u.year] = { amt: 0, n: 0, priced: 0, area: 0 });
      y.n++; y.area += u.area; if (u.amt > 0) { y.amt += u.amt; y.priced++; }
    });
    var years = Object.keys(yr).map(Number).sort(function (a, b) { return a - b; });
    if (years.length) { var y0 = years[0], y1 = years[years.length - 1]; years = []; for (var y = y0; y <= y1; y++) { years.push(y); if (!yr[y]) yr[y] = { amt: 0, n: 0, priced: 0, area: 0 }; } }
    var boxW = (el.clientWidth || ($('kpis').clientWidth || 1000));
    var W = Math.max(320, Math.round(boxW >= 1000 ? boxW * 0.58 - 36 : boxW - 36));
    var mL = 46, mR = 12, T = 22, bH = 180, gap = 30, lH = 70, axH = 22, H = T + bH + gap + lH + axH;
    var plotW = W - mL - mR, n = years.length || 1, bw = plotW / n;
    var maxA = Math.max.apply(null, years.map(function (y) { return yr[y].amt; }).concat([1]));
    var maxN = Math.max.apply(null, years.map(function (y) { return yr[y].n; }).concat([1]));
    var nice = function (mx, k) { var raw = mx / k, mag = Math.pow(10, Math.floor(Math.log10(raw))), s = raw / mag; var st = (s <= 1 ? 1 : s <= 2 ? 2 : s <= 2.5 ? 2.5 : s <= 5 ? 5 : 10) * mag; return { st: st, top: Math.ceil(mx / st) * st }; };
    var na = nice(maxA, 4), nn = nice(maxN, 3);
    var yA = function (v) { return T + bH - v / na.top * bH; }, yN = function (v) { return T + bH + gap + lH - v / nn.top * lH; };
    var jo = na.top >= 10000, lab = function (v) { if (!jo) return fmt(v); var x = v / 10000; return Math.abs(x - Math.round(x)) < 1e-9 ? x.toFixed(0) : x.toFixed(1); };
    var inPeriod = function (y) { return !!f.years[String(y)]; };
    var svg = '<svg class="dcsvg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="연도별 거래규모 막대와 거래건수 선 그래프">';
    for (var v = 0; v <= na.top + 1e-6; v += na.st) {
      var yy = yA(v).toFixed(1);
      svg += '<line class="g" x1="' + mL + '" x2="' + (W - mR) + '" y1="' + yy + '" y2="' + yy + '"/><text class="ty" x="' + (mL - 6) + '" y="' + yy + '" dy="0.32em">' + lab(v) + '</text>';
    }
    svg += '<text class="tunit" x="4" y="10">거래규모(' + (jo ? '조원' : '억원') + ')</text>';
    for (v = 0; v <= nn.top + 1e-6; v += nn.st) {
      var y2 = yN(v).toFixed(1);
      svg += '<line class="g" x1="' + mL + '" x2="' + (W - mR) + '" y1="' + y2 + '" y2="' + y2 + '"/><text class="ty" x="' + (mL - 6) + '" y="' + y2 + '" dy="0.32em">' + fmt(v) + '</text>';
    }
    svg += '<text class="tunit" x="4" y="' + (T + bH + gap - 10) + '">거래건수(건)</text>';
    var pts = [], every = Math.max(1, Math.ceil(n / (W < 560 ? 6 : 12)));
    years.forEach(function (y, i) {
      var a = yr[y], x = mL + i * bw, w = Math.max(2, bw - Math.max(2, bw * 0.28)), bx = x + (bw - w) / 2, top = yA(a.amt);
      var dim = inPeriod(y) ? '' : ' dim';
      if (a.amt > 0) svg += '<path class="bar' + dim + '" d="M' + bx.toFixed(1) + ' ' + (T + bH) + 'V' + (top + 3).toFixed(1) + 'q0 -3 3 -3h' + Math.max(0, w - 6).toFixed(1) + 'q3 0 3 3V' + (T + bH) + 'Z"/>';
      pts.push([x + bw / 2, yN(a.n), dim]);
      if ((n - 1 - i) % every === 0) svg += '<text class="tx" x="' + (x + bw / 2).toFixed(1) + '" y="' + (H - 6) + '">' + (n > 12 ? "'" + String(y).slice(2) : y) + '</text>';
    });
    if (pts.length) {
      svg += '<path class="cl" d="' + pts.map(function (p, i) { return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join('') + '"/>';
      pts.forEach(function (p) { svg += '<circle class="cd' + p[2] + '" cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="3.5"/>'; });
    }
    years.forEach(function (y, i) { svg += '<rect class="hit" data-i="' + i + '" x="' + (mL + i * bw).toFixed(1) + '" y="0" width="' + bw.toFixed(1) + '" height="' + (H - axH) + '"/>'; });
    svg += '<line class="xh" id="dcXh" x1="-9" x2="-9" y1="' + T + '" y2="' + (H - axH) + '"/></svg><div class="mk-tip" id="dcTip" hidden></div>';
    var totA = 0, totN = 0; years.forEach(function (y) { if (inPeriod(y)) { totA += yr[y].amt; totN += yr[y].n; } });

    // 2) 상위 10개 매수자(지금 조건 그대로)
    var bu = {}, cur = dealUnits(filtered()), sumAmt = 0;
    cur.forEach(function (u) {
      var b = u.buyer; if (!b || /^[?\-–]+$/.test(b)) return;
      var x = bu[b] || (bu[b] = { n: 0, amt: 0, area: 0, priced: 0 });
      x.n++; x.area += u.area; if (u.amt > 0) { x.amt += u.amt; x.priced++; }
      sumAmt += u.amt > 0 ? u.amt : 0;
    });
    var key = DC.sort, names = Object.keys(bu).sort(function (a, b) { return (bu[b][key] - bu[a][key]) || (bu[b].amt - bu[a].amt) || (bu[b].n - bu[a].n); }).slice(0, 10);
    var th = function (k, label) { return '<th class="r sortable' + (DC.sort === k ? ' on' : '') + '" data-dcs="' + k + '">' + label + (DC.sort === k ? ' ▼' : '') + '</th>'; };
    var t = '<table class="subtable dctab"><thead><tr><th class="r">#</th><th>매수자</th>' + th('n', '거래') + th('amt', '규모(억원)') + th('area', '연면적(평)') + '<th class="r">규모 비중</th></tr></thead><tbody>';
    names.forEach(function (b, i) {
      var x = bu[b];
      t += '<tr data-buyer="' + esc(b) + '" title="누르면 이 이름이 들어간 거래만 지도·목록에 표시"><td class="r rk">' + (i + 1) + '</td><td class="bn">' + esc(b) + '</td><td class="r">' + x.n + '건</td><td class="r">' + (x.amt ? fmt(x.amt) : '–') + (x.priced < x.n && x.amt ? '<small>' + x.priced + '건 공개</small>' : '') + '</td><td class="r">' + fmt(x.area) + '</td><td class="r">' + (sumAmt && x.amt ? (x.amt / sumAmt * 100).toFixed(1) + '%' : '–') + '</td></tr>';
    });
    if (!names.length) t += '<tr><td colspan="6" class="empty">조건에 맞는 거래가 없습니다</td></tr>';
    t += '</tbody></table>';

    el.innerHTML = '<div class="dcgrid"><section class="card whcard"><div class="card-head"><b>연도별 거래규모 · 거래건수</b><span class="count">막대 = 매매가 공개 거래 합계, 선 = 거래 건수 · 포트폴리오는 1건 · 진한 막대 = 선택한 기간(' + fmt(totN) + '건 · ' + eok(totA) + ')</span></div><div class="dcbody" id="dcPlot">' + svg + '</div></section>' +
      '<section class="card whcard"><div class="card-head"><b>상위 10개 매수자</b><span class="count">지금 조건 기준 · 머리글을 누르면 정렬</span></div><div class="tablewrap">' + t + '</div></section></div>';
    // 연도 마우스 오버
    var plot = $('dcPlot'), tip = $('dcTip'), xh = $('dcXh');
    plot.querySelectorAll('.hit').forEach(function (h) {
      var show = function () {
        var i = +h.getAttribute('data-i'), y = years[i], a = yr[y], cx = mL + i * bw + bw / 2;
        xh.setAttribute('x1', cx); xh.setAttribute('x2', cx);
        tip.innerHTML = '<div class="tt-d">' + y + '년' + (inPeriod(y) ? '' : ' (기간 밖)') + '</div><div class="tt-r"><span class="sw" style="background:#2a78d6;border-radius:2px"></span>거래규모<b>' + (a.amt ? eok(a.amt) : '–') + '</b></div>' +
          '<div class="tt-r"><span class="sw" style="background:#1d2433"></span>거래건수<b>' + a.n + '건</b></div><div class="tt-r muted">금액 공개 ' + a.priced + '건 · 연면적 ' + man(a.area) + '만평</div>';
        tip.hidden = false;
        var tw = tip.offsetWidth, left = cx + 12; if (left + tw > W - 4) left = cx - tw - 12;
        tip.style.left = Math.max(4, left) + 'px'; tip.style.top = '8px';
      };
      h.addEventListener('mouseenter', show); h.addEventListener('mousemove', show);
      h.addEventListener('touchstart', show, { passive: true });
    });
    plot.addEventListener('mouseleave', function () { tip.hidden = true; xh.setAttribute('x1', -9); xh.setAttribute('x2', -9); });
    el.querySelectorAll('[data-dcs]').forEach(function (b) { b.addEventListener('click', function () { DC.sort = b.getAttribute('data-dcs'); store('lmap_dcsort', DC.sort); dealCharts(); }); });
    el.querySelectorAll('[data-buyer]').forEach(function (tr) {
      tr.addEventListener('click', function () {
        var b = tr.getAttribute('data-buyer'); f.q = b; renderFilters(); draw();
        $('map').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });
  }
  var dcRsz = null;
  window.addEventListener('resize', function () { if (S.view === 'mkt' || S.tab !== 'deals' || !S.data) return; clearTimeout(dcRsz); dcRsz = setTimeout(dealCharts, 150); });

  /* ---------------- 금융지표 탭 (2026-12-16) ----------------
     서버 set=mkt: 한국은행 ECOS(기준금리·CD·국고채 3/10년·회사채 AA-·원/달러), 뉴욕 연준 미국 기준금리(목표범위)·미 재무부 국채 10년 — 최근 10년 일별. (12/16 SOFR → 미국 기준금리, 12/19 FRED 403 → 뉴욕 연준·미 재무부)
     지도·목록은 숨기고 카드(값·변화·스파크라인) + 추이 차트(그룹·기간 선택, 마우스 오버 툴팁, 표 보기)를 보여 줌.
     S.tab(지도 탭)은 그대로 두고 S.view = 'mkt'로만 구분 → 지도 쪽 코드에 영향 없음 */
  var MK_DEF = {
    base: { name: '기준금리', unit: '%', src: '한국은행', step: true },
    cd: { name: 'CD 91일', unit: '%', src: '한국은행' },
    ktb3: { name: '국고채 3년', unit: '%', src: '한국은행' },
    ktb10: { name: '국고채 10년', unit: '%', src: '한국은행' },
    corp: { name: '회사채 3년 AA-', unit: '%', src: '한국은행' },
    fed: { name: '미국 기준금리', lname: '미국 기준금리(상단)', unit: '%', src: '뉴욕 연준', step: true, raw: 'fedu' },
    ust10: { name: '미 국채 10년', unit: '%', src: '미 재무부' },
    usdkrw: { name: '원/달러 환율', unit: '원', src: '한국은행' },
    credit: { name: '신용스프레드', sub: '회사채 AA- − 국고채 3년', unit: 'bp', src: '한국은행 값으로 계산', calc: ['corp', 'ktb3'] },
    term: { name: '장단기 금리차', sub: '국고채 10년 − 3년', unit: 'bp', src: '한국은행 값으로 계산', calc: ['ktb10', 'ktb3'] }
  };
  var MK_CARDS = ['base', 'cd', 'ktb3', 'ktb10', 'corp', 'fed', 'ust10', 'usdkrw', 'credit', 'term'];
  // 그룹 안 색 순서 = 검증한 범주형 팔레트 순서(인접 색 색각 구분 통과). 같은 지표는 그룹이 달라도 같은 색
  var MK_GROUPS = [
    { id: 'kr', name: '국내 금리', ids: ['base', 'cd', 'ktb3', 'ktb10', 'corp'], colors: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4'] },
    { id: 'krus', name: '한·미 금리', ids: ['base', 'ktb10', 'fed', 'ust10'], colors: ['#2a78d6', '#eda100', '#008300', '#6250d6'] },
    { id: 'spr', name: '금리차', ids: ['credit', 'term'], colors: ['#2a78d6', '#eb6834'] },
    { id: 'fx', name: '환율', ids: ['usdkrw'], colors: ['#2a78d6'] }
  ];
  // 차트 기간(그래프 위 버튼). 카드 스파크라인은 최근 1년 고정
  var MK_PERIODS = [['10y', '10년', 3653], ['5y', '5년', 1827], ['3y', '3년', 1096], ['1y', '1년', 365], ['6m', '6개월', 183]];
  var MK = { raw: null, ser: {}, period: loadStore('lmap_mkp2') || '1y', group: 'kr', hide: {}, focus: null, table: false, loading: false };

  function mkDate(s) { s = String(s); return Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)); }
  function mkYmd(t, withYear) { var d = new Date(t); return (withYear ? String(d.getUTCFullYear()).slice(2) + '.' : '') + (d.getUTCMonth() + 1) + '.' + d.getUTCDate(); }
  // 값 표시: 금리는 소수 2~3자리(국고채는 3자리), 환율 1자리, bp는 정수
  function mkVal(id, v, plain) {
    if (v == null || !isFinite(v)) return '-';
    var u = MK_DEF[id].unit;
    if (u === 'bp') return Math.round(v) + (plain ? 'bp' : '<small>bp</small>');
    if (u === '원') return v.toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + (plain ? '원' : '<small>원</small>');
    var s = v.toFixed(3).replace(/0$/, '');
    return s + (plain ? '%' : '<small>%</small>');
  }
  // 변화: 금리·금리차 = bp, 환율 = 원(%)
  function mkChg(id, d) {
    if (d == null || !isFinite(d)) return { t: '-', cls: 'flat' };
    var u = MK_DEF[id].unit, cls = Math.abs(d) < 1e-9 ? 'flat' : d > 0 ? 'up' : 'down';
    var sign = cls === 'up' ? '+' : cls === 'down' ? '−' : '';
    var t = u === '원' ? sign + Math.abs(d).toLocaleString('ko-KR', { maximumFractionDigits: 1 }) + '원' : sign + Math.round(Math.abs(u === 'bp' ? d : d * 100)) + 'bp';
    if (cls === 'flat') t = u === '원' ? '0원' : '0bp';
    return { t: t, cls: cls };
  }
  // 날짜 t 이전(포함) 마지막 값
  function mkAt(arr, t) {
    var lo = 0, hi = arr.length - 1, ans = -1;
    while (lo <= hi) { var m = (lo + hi) >> 1; if (arr[m].t <= t) { ans = m; lo = m + 1; } else hi = m - 1; }
    return ans < 0 ? null : arr[ans];
  }
  function mkPrep(d) {
    MK.raw = d; MK.ser = {};
    var S0 = d.series || {};
    Object.keys(MK_DEF).forEach(function (id) {
      var def = MK_DEF[id];
      if (def.calc) {
        var a = MK.ser[def.calc[0]], b = MK.ser[def.calc[1]];
        if (!a || !b) { MK.ser[id] = null; return; }
        var bm = {}; b.forEach(function (p) { bm[p.t] = p.v; });
        MK.ser[id] = a.filter(function (p) { return bm[p.t] != null; }).map(function (p) { return { t: p.t, v: Math.round((p.v - bm[p.t]) * 1000) / 10 }; });
        if (!MK.ser[id].length) MK.ser[id] = null;
        return;
      }
      var x = S0[def.raw || id];
      MK.ser[id] = x && x.d && x.d.length ? x.d.map(function (p) { return { t: mkDate(p[0]), v: +p[1] }; }) : null;
    });
  }
  // 미국 기준금리 목표범위 '하단~상단%'(하단 자료가 없으면 상단만)
  function mkFedRange() {
    var u = MK.ser.fed, l = MK.raw && MK.raw.series && MK.raw.series.fedl && MK.raw.series.fedl.d;
    if (!u) return '-';
    var hi = u[u.length - 1].v, lo = l && l.length ? +l[l.length - 1][1] : null;
    if (lo == null || Math.abs(hi - lo - 0.25) > 1e-6) lo = Math.max(0, hi - 0.25);   // 상·하단 갱신일이 하루 어긋날 때(범위 폭은 0.25%p)
    return lo.toFixed(2) + '~' + hi.toFixed(2) + '%';
  }
  function mkErr(id) {
    var def = MK_DEF[id], x = MK.raw && MK.raw.series ? MK.raw.series[def.calc ? def.calc[0] : (def.raw || id)] : null;
    if (x && x.err === 'nokey') return 'ECOS 인증키 설정 필요';
    return '자료를 받지 못했습니다' + (x && x.err && x.err !== 'empty' ? ' (' + x.err + ')' : '');
  }
  function mkDays() { for (var i = 0; i < MK_PERIODS.length; i++) if (MK_PERIODS[i][0] === MK.period) return MK_PERIODS[i][2]; return 183; }
  function mkWin(arr, days) { if (!arr || !arr.length) return []; var from = arr[arr.length - 1].t - (days || mkDays()) * 864e5; return arr.filter(function (p) { return p.t >= from; }); }

  function mkLoad(force) {
    if (MK.loading || (MK.raw && !force)) { mkRender(); return; }
    MK.loading = true;
    $('mkt').innerHTML = '<p class="empty">시장 지표를 불러오는 중… (처음 한 번은 5~10초 걸릴 수 있습니다)</p>';
    fetch(apiUrl('set=mkt'), { redirect: 'follow' }).then(function (r) { return r.json(); }).then(function (d) {
      MK.loading = false;
      if (!d || !d.ok || !d.series) { $('mkt').innerHTML = '<p class="empty">시장 지표를 불러오지 못했습니다. ' + esc((d && d.message) || '(서버에 금융지표 기능이 아직 배포되지 않았을 수 있습니다)') + '</p>'; return; }
      mkPrep(d);
      if (S.view === 'mkt') mkRender();
    }).catch(function (err) {
      MK.loading = false;
      $('mkt').innerHTML = '<p class="empty">시장 지표를 불러오지 못했습니다. (' + esc(err && err.message ? err.message : err) + ')</p>';
    });
  }

  function showMkt(on) {
    if (on && S.view !== 'mkt' && S.map) { try { S.mapC = S.map.getCenter(); } catch (e) { /* noop */ } }
    S.view = on ? 'mkt' : 'map';
    document.body.classList.toggle('view-mkt', on);
    $('mkt').hidden = !on;
    Array.prototype.forEach.call(document.querySelectorAll('.tab'), function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === (on ? 'mkt' : S.tab)); });
    if (on) {
      clearSearchPin();
      var el = $('srcNote');
      if (!el) { setSrc(''); el = $('srcNote'); }
      if (el) el.innerHTML = '<b>출처</b> 한국은행 경제통계시스템(ECOS) · 뉴욕 연방준비은행 · 미 재무부<span class="dot-sep">·</span><b>조사방법</b> 공식 공개 API에서 최근 10년 일별 값을 받아 6시간마다 갱신합니다. 금리차는 같은 날짜 값의 차이(bp)입니다.';
      mkLoad(false);
    } else if (S.map) {
      var c = S.mapC;   // 숨겨 둔 동안 크기가 바뀌었을 수 있어 다시 맞춤(중심 유지)
      setTimeout(function () { try { S.map.relayout(); if (c) S.map.setCenter(c); } catch (e) { /* noop */ } }, 30);
    }
  }

  function mkSpark(arr) {
    var w = 220, h = 44, p = 3;
    if (!arr || arr.length < 2) return '<svg class="mkc-spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none"></svg>';
    var t0 = arr[0].t, t1 = arr[arr.length - 1].t, lo = Infinity, hi = -Infinity;
    arr.forEach(function (q) { if (q.v < lo) lo = q.v; if (q.v > hi) hi = q.v; });
    if (hi - lo < 1e-9) { hi += 0.5; lo -= 0.5; }
    var X = function (t) { return p + (t - t0) / Math.max(1, t1 - t0) * (w - p * 2); }, Y = function (v) { return p + (hi - v) / (hi - lo) * (h - p * 2); };
    var d = arr.map(function (q, i) { return (i ? 'L' : 'M') + X(q.t).toFixed(1) + ' ' + Y(q.v).toFixed(1); }).join('');
    var last = arr[arr.length - 1];
    return '<svg class="mkc-spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" aria-hidden="true">' +
      '<path class="sp-area" d="' + d + 'L' + X(t1).toFixed(1) + ' ' + h + 'L' + X(t0).toFixed(1) + ' ' + h + 'Z"/>' +
      '<path class="sp-line" d="' + d + '" vector-effect="non-scaling-stroke"/>' +
      '<circle class="sp-dot" cx="' + X(last.t).toFixed(1) + '" cy="' + Y(last.v).toFixed(1) + '" r="3"/></svg>';
  }
  function mkCard(id) {
    var def = MK_DEF[id], arr = MK.ser[id];
    var sub = id === 'fed' && arr ? '목표범위 ' + mkFedRange() : def.sub;
    var name = '<span class="mkc-name">' + esc(def.name) + (sub ? '<em>' + esc(sub) + '</em>' : '') + '</span>';
    if (!arr) return '<div class="mkc off" data-id="' + id + '"><div class="mkc-top">' + name + '</div><div class="mkc-none">' + esc(mkErr(id)) + '</div></div>';
    var last = arr[arr.length - 1], prev = arr.length > 1 ? arr[arr.length - 2] : null;
    var m1 = mkAt(arr, last.t - 30 * 864e5), y1 = mkAt(arr, last.t - 365 * 864e5);
    var c0 = mkChg(id, prev ? last.v - prev.v : null), c1 = mkChg(id, m1 ? last.v - m1.v : null), c2 = mkChg(id, y1 ? last.v - y1.v : null);
    var arrow = c0.cls === 'up' ? '▲ ' : c0.cls === 'down' ? '▼ ' : '';
    var foc = MK.focus === id ? ' on' : '';
    return '<button type="button" class="mkc' + foc + '" data-id="' + id + '" title="눌러서 아래 추이 차트에서 보기">' +
      '<div class="mkc-top">' + name + '<span class="mkc-chg ' + c0.cls + '" title="직전 관측일 대비">' + arrow + c0.t.replace(/^[+−]/, '') + '</span></div>' +
      '<div class="mkc-val">' + mkVal(id, last.v) + '</div>' +
      '<div class="mkc-sub">1개월 <b class="' + c1.cls + '">' + c1.t + '</b><span class="dot-sep">·</span>1년 <b class="' + c2.cls + '">' + c2.t + '</b></div>' +
      mkSpark(mkWin(arr, 365)) +
      '<div class="mkc-foot">' + esc(def.src) + '<span>' + mkYmd(last.t, true) + ' 기준</span></div></button>';
  }

  // 머리글 한 줄 요약
  function mkTake() {
    var s = MK.ser, parts = [];
    var lastChange = function (arr) { for (var i = arr.length - 1; i > 0; i--) if (Math.abs(arr[i].v - arr[i - 1].v) > 1e-9) return arr[i]; return null; };
    if (s.base) { var b = s.base[s.base.length - 1], lc = lastChange(s.base); parts.push('기준금리 <b>' + mkVal('base', b.v, true) + '</b>' + (lc ? '(' + mkYmd(lc.t, true) + ' 변경 후 유지)' : '')); }
    if (s.ktb3) { var k = s.ktb3[s.ktb3.length - 1], k1 = mkAt(s.ktb3, k.t - 30 * 864e5); parts.push('국고채 3년 <b>' + mkVal('ktb3', k.v, true) + '</b>' + (k1 ? '(1개월 ' + mkChg('ktb3', k.v - k1.v).t + ')' : '')); }
    if (s.credit) parts.push('신용스프레드 <b>' + mkVal('credit', s.credit[s.credit.length - 1].v, true) + '</b>');
    if (s.usdkrw) parts.push('원/달러 <b>' + mkVal('usdkrw', s.usdkrw[s.usdkrw.length - 1].v, true) + '</b>');
    if (s.fed) parts.push('미국 기준금리 <b>' + mkFedRange() + '</b>');
    $('take').innerHTML = parts.length ? parts.join(', ') + '입니다.' : '시장 지표';
    $('sumNote').textContent = '시장 지표 · ' + (MK.raw && MK.raw.at ? MK.raw.at.replace(/^(\d{4})-(\d{2})-(\d{2})/, '$1.$2.$3') + ' 조회' : '');
  }

  function mkRender() {
    if (!MK.raw) return;
    mkTake();
    var noKey = MK.raw.hasKey === false;
    var h = '';
    if (noKey) h += '<div class="mk-alert"><b>국내 지표를 보려면 한국은행 ECOS 인증키가 필요합니다.</b> ECOS(ecos.bok.or.kr) 인증키를 Apps Script \'물류 지도 API\' → 프로젝트 설정 → 스크립트 속성에 이름 <code>ecos_key</code>로 넣으면 다음 조회부터 나옵니다.</div>';
    h += '<div class="mk-bar"><div class="mk-bar-l"><h2>시장 지표</h2><span>추이선은 최근 1년 · 카드를 누르면 아래 차트에서 그 지표를 강조합니다</span></div></div>';
    h += '<div class="mk-grid">' + MK_CARDS.map(mkCard).join('') + '</div>';
    h += '<section class="card mk-chart"><div class="mkch-head"><div class="seg" id="mkGrp" role="tablist">' +
      MK_GROUPS.map(function (g) { return '<button type="button" data-g="' + g.id + '"' + (g.id === MK.group ? ' class="on"' : '') + '>' + g.name + '</button>'; }).join('') +
      '</div><div class="mkch-tools"><div class="seg" id="mkPer" role="group" aria-label="기간">' +
      MK_PERIODS.map(function (p) { return '<button type="button" data-p="' + p[0] + '"' + (p[0] === MK.period ? ' class="on"' : '') + '>' + p[1] + '</button>'; }).join('') +
      '</div><span class="mkch-unit" id="mkUnit"></span><button type="button" class="chip" id="mkTbl">' + (MK.table ? '차트로 보기' : '표로 보기') + '</button></div></div>' +
      '<div class="mk-legend" id="mkLeg"></div><div class="mk-plot" id="mkPlot"></div></section>';
    h += '<p class="mk-src">기준금리·CD 91일·국고채·회사채 3년 AA-·원/달러(매매기준율): 한국은행 경제통계시스템(ECOS) · 미국 기준금리(연방기금 목표범위, 차트는 상단): 뉴욕 연방준비은행 · 미 국채 10년: 미 재무부 국채 수익률 곡선. 카드의 큰 숫자 옆 표시는 직전 관측일 대비 변화이며, 금리는 bp(0.01%p) 단위입니다. 공휴일·주말은 값이 없어 직전 값으로 봅니다. 내부 참고용입니다.</p>';
    $('mkt').innerHTML = h;
    $('mkt').querySelectorAll('#mkPer button').forEach(function (b) { b.addEventListener('click', function () { MK.period = b.getAttribute('data-p'); store('lmap_mkp2', MK.period); mkRender(); }); });
    $('mkt').querySelectorAll('#mkGrp button').forEach(function (b) { b.addEventListener('click', function () { MK.group = b.getAttribute('data-g'); MK.focus = null; mkRender(); }); });
    $('mkTbl').addEventListener('click', function () { MK.table = !MK.table; mkRender(); });
    $('mkt').querySelectorAll('button.mkc').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-id');
        if (MK.focus === id) { MK.focus = null; mkRender(); return; }
        MK.focus = id;
        var g = MK_GROUPS.filter(function (x) { return x.id === MK.group && x.ids.indexOf(id) >= 0; })[0] || MK_GROUPS.filter(function (x) { return x.ids.indexOf(id) >= 0; })[0];
        MK.group = g.id; MK.hide[id] = false;
        mkRender();
        var c = document.querySelector('.mk-chart'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    });
    mkChart();
  }

  function mkNice(lo, hi, n) {
    var span = hi - lo, raw = span / n, mag = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / mag;
    var step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
    var a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, out = [];
    for (var v = a; v <= b + step * 1e-6; v += step) out.push(Math.round(v / step) * step);
    return { ticks: out, lo: a, hi: b, step: step };
  }
  function mkTick(unit, v, step) {
    if (unit === '원') return Math.round(v).toLocaleString('ko-KR');
    if (unit === 'bp') return String(Math.round(v));
    var dec = 0; while (dec < 3 && Math.abs(step * Math.pow(10, dec) - Math.round(step * Math.pow(10, dec))) > 1e-6) dec++;
    return v.toFixed(Math.max(dec, 2));
  }

  function mkChart() {
    var G = MK_GROUPS.filter(function (g) { return g.id === MK.group; })[0];
    var plot = $('mkPlot'), leg = $('mkLeg');
    if (!G || !plot) return;
    var unit = MK_DEF[G.ids[0]].unit;
    $('mkUnit').textContent = unit === '%' ? '단위: 연 %' : unit === 'bp' ? '단위: bp' : '단위: 원';
    var lines = G.ids.map(function (id, i) { return { id: id, c: G.colors[i], all: MK.ser[id], pts: mkWin(MK.ser[id]) }; });
    var avail = lines.filter(function (l) { return l.pts.length; });
    // 범례: 색 점 + 이름 + 최근 값(누르면 숨기기/보이기)
    leg.innerHTML = lines.map(function (l) {
      var lastV = l.all && l.all.length ? mkVal(l.id, l.all[l.all.length - 1].v, true) : mkErr(l.id);
      var off = !l.pts.length || MK.hide[l.id];
      return '<button type="button" class="mkl' + (off ? ' off' : '') + (MK.focus === l.id ? ' foc' : '') + '" data-id="' + l.id + '"' + (l.pts.length ? '' : ' disabled') + '>' +
        '<span class="sw" style="background:' + l.c + '"></span>' + esc(MK_DEF[l.id].lname || MK_DEF[l.id].name) + ' <b>' + esc(lastV) + '</b></button>';
    }).join('');
    leg.querySelectorAll('.mkl').forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.getAttribute('data-id'), shown = avail.filter(function (l) { return !MK.hide[l.id]; });
        if (!MK.hide[id] && shown.length <= 1) return;   // 하나는 남김
        MK.hide[id] = !MK.hide[id]; if (MK.hide[id] && MK.focus === id) MK.focus = null;
        mkChart();
      });
    });
    var vis = avail.filter(function (l) { return !MK.hide[l.id]; });
    if (!vis.length) { plot.innerHTML = '<p class="empty">' + esc(lines.length ? mkErr(lines[0].id) : '표시할 지표가 없습니다') + '</p>'; return; }
    if (MK.table) { plot.innerHTML = mkTable(vis); return; }

    var W = Math.max(300, plot.clientWidth || 800), H = W < 560 ? 250 : 330;
    var m = { l: unit === '원' ? 58 : 46, r: 16, t: 14, b: 28 };
    var t0 = Infinity, t1 = -Infinity, lo = Infinity, hi = -Infinity;
    vis.forEach(function (l) { l.pts.forEach(function (p) { if (p.t < t0) t0 = p.t; if (p.t > t1) t1 = p.t; if (p.v < lo) lo = p.v; if (p.v > hi) hi = p.v; }); });
    var pad = (hi - lo) * 0.08 || (unit === '원' ? 10 : unit === 'bp' ? 5 : 0.1);
    var ny = mkNice(lo >= 0 ? Math.max(0, lo - pad) : lo - pad, hi + pad, H < 300 ? 4 : 5);   // 0 아래로 내려가지 않게
    var X = function (t) { return m.l + (t - t0) / Math.max(1, t1 - t0) * (W - m.l - m.r); };
    var Y = function (v) { return m.t + (ny.hi - v) / (ny.hi - ny.lo) * (H - m.t - m.b); };
    var s = '<svg class="mk-svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">';
    // 가로 눈금
    ny.ticks.forEach(function (v) {
      var y = Y(v).toFixed(1);
      s += '<line class="g' + (unit === 'bp' && Math.abs(v) < 1e-9 ? ' zero' : '') + '" x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + y + '" y2="' + y + '"/>';
      s += '<text class="ty" x="' + (m.l - 8) + '" y="' + y + '" dy="0.32em">' + mkTick(unit, v, ny.step) + '</text>';
    });
    // 세로 눈금: 달 첫날, 최대 7개
    // 세로 눈금: 2년 반 넘으면 해마다(1월 1일, 'YYYY'), 아니면 달 첫날('YY.MM') — 최대 7개(휴대폰 4개)
    var d0 = new Date(t0), marks = [], yearly = t1 - t0 > 913 * 864e5;
    for (var y0 = d0.getUTCFullYear(), mo = d0.getUTCMonth() + 1; ; mo++) {
      var t = Date.UTC(y0, mo, 1); if (t > t1) break;
      if (!yearly || new Date(t).getUTCMonth() === 0) marks.push(t);
    }
    var stepM = Math.max(1, Math.ceil(marks.length / (W < 560 ? 4 : 7)));
    marks.forEach(function (t, i) {
      if (i % stepM) return;
      var x = X(t).toFixed(1), d = new Date(t);
      s += '<line class="gx" x1="' + x + '" x2="' + x + '" y1="' + m.t + '" y2="' + (H - m.b) + '"/>';
      s += '<text class="tx" x="' + x + '" y="' + (H - m.b + 18) + '">' + (yearly ? d.getUTCFullYear() : String(d.getUTCFullYear()).slice(2) + '.' + String(d.getUTCMonth() + 1).padStart(2, '0')) + '</text>';
    });
    // 고른 기간보다 자료가 짧으면 차트 아래 안내
    var shortNote = vis.filter(function (l) { return l.all[0].t > l.all[l.all.length - 1].t - mkDays() * 864e5 + 30 * 864e5; }).map(function (l) { return MK_DEF[l.id].name + ' ' + mkYmd(l.all[0].t, true) + '부터'; });
    // 선(기준금리는 계단형). 하나뿐이면 옅은 면
    vis.forEach(function (l) {
      var step = MK_DEF[l.id].step, d = '';
      l.pts.forEach(function (p, i) {
        var x = X(p.t).toFixed(1), y = Y(p.v).toFixed(1);
        if (!i) d += 'M' + x + ' ' + y;
        else if (step) d += 'H' + x + 'V' + y;
        else d += 'L' + x + ' ' + y;
      });
      var cls = MK.focus ? (MK.focus === l.id ? ' foc' : ' dim') : '';
      if (vis.length === 1) s += '<path class="area" style="fill:' + l.c + '" d="' + d + 'L' + X(l.pts[l.pts.length - 1].t).toFixed(1) + ' ' + (H - m.b) + 'L' + X(l.pts[0].t).toFixed(1) + ' ' + (H - m.b) + 'Z"/>';
      s += '<path class="ln' + cls + '" style="stroke:' + l.c + '" d="' + d + '"/>';
      var last = l.pts[l.pts.length - 1];
      s += '<circle class="end' + cls + '" style="fill:' + l.c + '" cx="' + X(last.t).toFixed(1) + '" cy="' + Y(last.v).toFixed(1) + '" r="4"/>';
    });
    s += '<line class="xh" id="mkXh" y1="' + m.t + '" y2="' + (H - m.b) + '" x1="-9" x2="-9"/><g id="mkHd"></g>';
    s += '<rect class="hit" x="' + m.l + '" y="0" width="' + (W - m.l - m.r) + '" height="' + H + '"/></svg><div class="mk-tip" id="mkTip" hidden></div>' +
      (shortNote.length ? '<p class="mk-short">자료 시작: ' + esc(shortNote.join(' · ')) + '</p>' : '');
    plot.innerHTML = s;
    // 마우스 오버: 세로선 + 각 선의 값 + 툴팁
    var hit = plot.querySelector('.hit'), xh = $('mkXh'), hd = $('mkHd'), tip = $('mkTip');
    var allT = [], tl = vis.filter(function (l) { return !MK_DEF[l.id].step; });   // 기준금리(달력일)만 있으면 그대로, 아니면 영업일 기준
    (tl.length ? tl : vis).forEach(function (l) { l.pts.forEach(function (p) { allT.push(p.t); }); });
    allT = allT.filter(function (t, i, a) { return a.indexOf(t) === i; }).sort(function (a, b) { return a - b; });
    var move = function (clientX) {
      var r = plot.querySelector('svg').getBoundingClientRect(), px = clientX - r.left;
      var tt = t0 + (px - m.l) / (W - m.l - m.r) * (t1 - t0), best = allT[0];
      for (var i = 0; i < allT.length; i++) { if (Math.abs(allT[i] - tt) < Math.abs(best - tt)) best = allT[i]; }
      var x = X(best);
      xh.setAttribute('x1', x); xh.setAttribute('x2', x);
      var rows = [], dots = '';
      vis.forEach(function (l) {
        var p = mkAt(l.pts, best); if (!p) return;
        dots += '<circle class="hd" style="fill:' + l.c + '" cx="' + x.toFixed(1) + '" cy="' + Y(p.v).toFixed(1) + '" r="4"/>';
        rows.push({ l: l, v: p.v });
      });
      hd.innerHTML = dots;
      rows.sort(function (a, b) { return b.v - a.v; });
      tip.innerHTML = '<div class="tt-d">' + mkYmd(best, true) + '</div>' + rows.map(function (q) {
        return '<div class="tt-r"><span class="sw" style="background:' + q.l.c + '"></span>' + esc(MK_DEF[q.l.id].lname || MK_DEF[q.l.id].name) + '<b>' + mkVal(q.l.id, q.v, true) + '</b></div>';
      }).join('');
      tip.hidden = false;
      var tw = tip.offsetWidth, left = x + 14;
      if (left + tw > W - 4) left = x - tw - 14;
      tip.style.left = Math.max(4, left) + 'px'; tip.style.top = (m.t + 6) + 'px';
    };
    var leave = function () { tip.hidden = true; hd.innerHTML = ''; xh.setAttribute('x1', -9); xh.setAttribute('x2', -9); };
    hit.addEventListener('mousemove', function (e) { move(e.clientX); });
    hit.addEventListener('mouseleave', leave);
    hit.addEventListener('touchstart', function (e) { if (e.touches[0]) move(e.touches[0].clientX); }, { passive: true });
    hit.addEventListener('touchmove', function (e) { if (e.touches[0]) move(e.touches[0].clientX); }, { passive: true });
  }
  // 표 보기: 최근 · 1개월 전 · 3개월 전 · 1년 전 · 기간 최고/최저
  function mkTable(vis) {
    var h = '<div class="tablewrap"><table class="mk-tbl"><thead><tr><th>지표</th><th>최근</th><th>1개월 전</th><th>3개월 전</th><th>1년 전</th><th>기간 최고</th><th>기간 최저</th></tr></thead><tbody>';
    vis.forEach(function (l) {
      var a = l.all, last = a[a.length - 1], hiP = l.pts[0], loP = l.pts[0];
      l.pts.forEach(function (p) { if (p.v > hiP.v) hiP = p; if (p.v < loP.v) loP = p; });
      var cell = function (p) { return p ? mkVal(l.id, p.v, true) + '<small>' + mkYmd(p.t, true) + '</small>' : '-'; };
      h += '<tr><td><span class="tn"><span class="sw" style="background:' + l.c + '"></span>' + esc(MK_DEF[l.id].lname || MK_DEF[l.id].name) + '</span></td><td class="num-cell"><b>' + cell(last) + '</b></td><td class="num-cell">' + cell(mkAt(a, last.t - 30 * 864e5)) +
        '</td><td class="num-cell">' + cell(mkAt(a, last.t - 91 * 864e5)) + '</td><td class="num-cell">' + cell(mkAt(a, last.t - 365 * 864e5)) + '</td><td class="num-cell">' + cell(hiP) + '</td><td class="num-cell">' + cell(loP) + '</td></tr>';
    });
    return h + '</tbody></table></div>';
  }
  var mkRsz = null;
  window.addEventListener('resize', function () { if (S.view !== 'mkt' || !MK.raw) return; clearTimeout(mkRsz); mkRsz = setTimeout(mkChart, 150); });

  document.addEventListener('DOMContentLoaded', boot);
})();
