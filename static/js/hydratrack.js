
/* ══════════════════════════════════════════════════
   UTILITY
══════════════════════════════════════════════════ */
function showPage(id) {
  document.querySelectorAll('.app-page').forEach(p => p.classList.remove('active'));
  document.getElementById(id).classList.add('active');
  if (id === 'adminPage') renderAdminUsers();
}
function setSidebarActive(btn) {
  document.querySelectorAll('.dash-sidebar .nav-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
}
function setSidebarActiveById() {
  document.querySelectorAll('.dash-sidebar .nav-btn').forEach((b,i) => {
    if (i===0) b.classList.add('active'); else b.classList.remove('active');
  });
}
function togglePw(id, btn) {
  const inp = document.getElementById(id);
  inp.type = inp.type==='password'?'text':'password';
  btn.textContent = inp.type==='password'?'👁':'🙈';
}
function updateAllClocks() {
  const now=new Date();
  const phOpts={timeZone:'Asia/Manila',month:'numeric',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit',hour12:true};
  const str=now.toLocaleString('en-PH',phOpts);
  ['loginClock','registerClock','dashClock','adminClock','forgotClock','resetClock'].forEach(id=>{
    const el=document.getElementById(id); if(el) el.innerText=str;
  });
  // Live PH clock badge on the meter hero (hh:mm AM/PM, ticking each second).
  const live = document.getElementById('liveClockText');
  if (live) {
    live.textContent = now.toLocaleTimeString('en-PH', {
      timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit', hour12: true
    });
  }
}
setInterval(updateAllClocks,1000); updateAllClocks();
function phTime(d){return new Date(d||Date.now()).toLocaleTimeString('en-PH',{timeZone:'Asia/Manila',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});}
function phDateTime(d){return new Date(d||Date.now()).toLocaleString('en-PH',{timeZone:'Asia/Manila',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});}

/* ══════════════════════════════════════════════════
   API HELPERS
══════════════════════════════════════════════════ */
const API = '';
function getToken()  { return sessionStorage.getItem('ht_token'); }
function setToken(t) { sessionStorage.setItem('ht_token', t); }
function clearToken(){ sessionStorage.removeItem('ht_token'); sessionStorage.removeItem('ht_user'); }
function setUser(u)  { sessionStorage.setItem('ht_user', JSON.stringify(u)); }
function getUser()   { try { return JSON.parse(sessionStorage.getItem('ht_user')||'null'); } catch { return null; } }

async function apiFetch(path, opts={}) {
  const token = getToken();
  const headers = {'Content-Type':'application/json',...(opts.headers||{})};
  if (token) headers['Authorization'] = 'Bearer '+token;
  return fetch(API+path, {...opts, headers});
}

/* ══════════════════════════════════════════════════
   AUTH
══════════════════════════════════════════════════ */
async function handleLogin() {
  const username = document.getElementById('loginUser').value.trim();
  const password = document.getElementById('loginPass').value;
  const errorEl  = document.getElementById('loginError');
  const pendEl   = document.getElementById('pendingNotice');
  const spinner  = document.getElementById('loginSpinner');
  errorEl.classList.remove('show'); pendEl.classList.remove('show');
  if (!username||!password) { errorEl.textContent='⚠ Please enter both username and password.'; errorEl.classList.add('show'); return; }
  spinner.classList.add('show');
  try {
    const res  = await apiFetch('/api/auth/login',{method:'POST',body:JSON.stringify({username,password})});
    const data = await res.json();
    spinner.classList.remove('show');
    if (res.status===403) { pendEl.classList.add('show'); document.getElementById('loginPass').value=''; return; }
    if (!res.ok) { errorEl.textContent='⚠ '+(data.error||'Invalid credentials.'); errorEl.classList.add('show'); document.getElementById('loginPass').value=''; return; }
    setToken(data.token); setUser(data.user);
    sessionStorage.setItem('loggedIn','true');
    sessionStorage.setItem('username',data.user.username);
    showPage('dashboardPage');
    if (data.user.is_admin) {document.getElementById('adminBtn').style.display='inline-block';}
    else {document.getElementById('adminBtn').style.display='none';const ac=document.getElementById('adminEdgeControls');if(ac)ac.style.display='none';}
    
    await loadDeviceIPsFromAPI();
    autoConnectAllCameras();
    startAutoCapture();
    loadReadingsHistoryFromAPI();
    setTimeout(preInitChartsIfNeeded,400);
    loadDashRecommendations();
  } catch(e) {
    spinner.classList.remove('show');
    errorEl.textContent='⚠ Could not reach server. Is Flask running?';
    errorEl.classList.add('show');
  }
}

/* ── Forgot-password / OTP-reset handlers ── */
async function handleForgotPassword() {
  const email   = (document.getElementById('forgotEmail').value || '').trim();
  const errEl   = document.getElementById('forgotError');
  const okEl    = document.getElementById('forgotSuccess');
  const okMsg   = document.getElementById('forgotSuccessMsg');
  const spinner = document.getElementById('forgotSpinner');
  errEl.classList.remove('show'); okEl.classList.remove('show');

  if (!email || !email.includes('@')) {
    errEl.textContent = '⚠ Please enter a valid email address.';
    errEl.classList.add('show');
    return;
  }

  spinner.classList.add('show');
  try {
    const res  = await apiFetch('/api/auth/forgot-password',
      { method: 'POST', body: JSON.stringify({ email }) });
    const data = await res.json();
    spinner.classList.remove('show');

    if (!res.ok) {
      errEl.textContent = '⚠ ' + (data.error || 'Could not process the request.');
      errEl.classList.add('show');
      return;
    }
    // Stash the email so the next page can use it without asking again.
    window._pendingResetEmail = email;
    // Brief acknowledgement, then jump to OTP entry.
    okMsg.textContent = '✅ Code sent. Check your inbox.';
    okEl.classList.add('show');
    setTimeout(() => {
      okEl.classList.remove('show');
      const hint = document.getElementById('resetEmailHint');
      if (hint) hint.textContent = email;
      showPage('resetPasswordPage');
      // Focus first OTP cell
      const first = document.querySelector('.otp-cell[data-i="0"]');
      if (first) { first.focus(); }
      // Clear any prior values
      document.querySelectorAll('.otp-cell').forEach(c => { c.value = ''; c.classList.remove('otp-filled'); });
      const p1 = document.getElementById('resetPass'); if (p1) p1.value = '';
      const p2 = document.getElementById('resetPassConfirm'); if (p2) p2.value = '';
      const e2 = document.getElementById('resetError'); if (e2) e2.classList.remove('show');
      const s2 = document.getElementById('resetSuccess'); if (s2) s2.classList.remove('show');
    }, 700);
  } catch (e) {
    spinner.classList.remove('show');
    errEl.textContent = '⚠ Could not reach server. Please try again.';
    errEl.classList.add('show');
  }
}

async function handleResendOtp() {
  const email = (window._pendingResetEmail || '').trim();
  const errEl = document.getElementById('resetError');
  const okEl  = document.getElementById('resetSuccess');
  const okMsg = document.getElementById('resetSuccessMsg');
  errEl.classList.remove('show'); okEl.classList.remove('show');
  if (!email) {
    errEl.textContent = '⚠ Missing email — go back and start over.';
    errEl.classList.add('show');
    return;
  }
  try {
    const res = await apiFetch('/api/auth/forgot-password',
      { method: 'POST', body: JSON.stringify({ email }) });
    const data = await res.json();
    if (!res.ok) {
      errEl.textContent = '⚠ ' + (data.error || 'Could not resend code.');
      errEl.classList.add('show');
      return;
    }
    okMsg.textContent = '✅ ' + (data.message || 'A new code has been sent.');
    okEl.classList.add('show');
    setTimeout(() => okEl.classList.remove('show'), 4000);
  } catch (e) {
    errEl.textContent = '⚠ Could not reach server.';
    errEl.classList.add('show');
  }
}

function _readOtpValue() {
  const cells = document.querySelectorAll('.otp-cell');
  let s = '';
  cells.forEach(c => s += (c.value || '').replace(/\D/g, '').slice(0, 1));
  return s;
}

async function handleResetPassword() {
  const email   = (window._pendingResetEmail || '').trim();
  const otp     = _readOtpValue();
  const pw1     = document.getElementById('resetPass').value || '';
  const pw2     = document.getElementById('resetPassConfirm').value || '';
  const errEl   = document.getElementById('resetError');
  const okEl    = document.getElementById('resetSuccess');
  const okMsg   = document.getElementById('resetSuccessMsg');
  const spinner = document.getElementById('resetSpinner');
  errEl.classList.remove('show'); okEl.classList.remove('show');

  if (!email) {
    errEl.textContent = '⚠ Missing email — please start over from the forgot-password page.';
    errEl.classList.add('show');
    return;
  }
  if (otp.length !== 6) {
    errEl.textContent = '⚠ Please enter the 6-digit code from your email.';
    errEl.classList.add('show');
    return;
  }
  if (pw1.length < 6) {
    errEl.textContent = '⚠ Password must be at least 6 characters.';
    errEl.classList.add('show');
    return;
  }
  if (pw1 !== pw2) {
    errEl.textContent = '⚠ Passwords do not match.';
    errEl.classList.add('show');
    return;
  }

  spinner.classList.add('show');
  try {
    const res  = await apiFetch('/api/auth/reset-password',
      { method: 'POST', body: JSON.stringify({ email, otp, new_password: pw1 }) });
    const data = await res.json();
    spinner.classList.remove('show');
    if (!res.ok) {
      errEl.textContent = '⚠ ' + (data.error || 'Could not reset password.');
      errEl.classList.add('show');
      // If attempts ran out, clear the OTP cells so they re-enter from a new email.
      if ((data.error || '').toLowerCase().includes('invalidated')) {
        document.querySelectorAll('.otp-cell').forEach(c => { c.value=''; c.classList.remove('otp-filled'); });
      }
      return;
    }
    okMsg.textContent = '✅ ' + (data.message || 'Password reset. You can now sign in.');
    okEl.classList.add('show');
    window._pendingResetEmail = null;
    setTimeout(() => { showPage('loginPage'); }, 2500);
  } catch (e) {
    spinner.classList.remove('show');
    errEl.textContent = '⚠ Could not reach server. Please try again.';
    errEl.classList.add('show');
  }
}

/* OTP cell wiring — auto-advance on input, backspace to retreat, paste-fill */
function initOtpInputs() {
  const cells = Array.from(document.querySelectorAll('.otp-cell'));
  if (!cells.length) return;
  cells.forEach((cell, idx) => {
    cell.addEventListener('input', (e) => {
      const v = (cell.value || '').replace(/\D/g, '').slice(0, 1);
      cell.value = v;
      if (v) {
        cell.classList.add('otp-filled');
        const next = cells[idx + 1];
        if (next) next.focus();
      } else {
        cell.classList.remove('otp-filled');
      }
    });
    cell.addEventListener('keydown', (e) => {
      if (e.key === 'Backspace' && !cell.value && idx > 0) {
        const prev = cells[idx - 1];
        if (prev) { prev.focus(); prev.value = ''; prev.classList.remove('otp-filled'); }
      }
      if (e.key === 'Enter') {
        // Submit when any cell triggers Enter
        handleResetPassword();
      }
    });
    cell.addEventListener('paste', (e) => {
      e.preventDefault();
      const text = (e.clipboardData || window.clipboardData).getData('text') || '';
      const digits = text.replace(/\D/g, '').slice(0, cells.length);
      digits.split('').forEach((d, i) => {
        if (cells[i]) {
          cells[i].value = d;
          cells[i].classList.add('otp-filled');
        }
      });
      const lastIdx = Math.min(digits.length, cells.length) - 1;
      if (lastIdx >= 0 && cells[lastIdx + 1]) cells[lastIdx + 1].focus();
      else if (lastIdx >= 0) cells[lastIdx].focus();
    });
  });
}
document.addEventListener('DOMContentLoaded', initOtpInputs);

async function handleRegister() {
  const first=document.getElementById('regFirst')?document.getElementById('regFirst').value.trim():'';
  const last=document.getElementById('regLast')?document.getElementById('regLast').value.trim():'';
  const username=document.getElementById('regUser').value.trim();
  const email=document.getElementById('regEmail').value.trim();
  const password=document.getElementById('regPass').value;
  const confirm=document.getElementById('regConfirm').value;
  const spinner=document.getElementById('regSpinner');
  if (!username||!email||!password||!confirm) { showRegError('⚠ Please fill in all fields.'); return; }
  if (username.length<3) { showRegError('⚠ Username must be at least 3 characters.'); return; }
  if (!email.includes('@')||!email.includes('.')) { showRegError('⚠ Please enter a valid email address.'); return; }
  if (password.length<6) { showRegError('⚠ Password must be at least 6 characters.'); return; }
  if (password!==confirm) { showRegError('⚠ Passwords do not match.'); return; }
  if (username.toLowerCase()==='admin') { showRegError('⚠ This username is reserved.'); return; }
  spinner.classList.add('show');
  document.getElementById('regBtn').disabled=true;
  try {
    const res=await apiFetch('/api/auth/register',{method:'POST',body:JSON.stringify({first_name:first||username,last_name:last||'User',username,email,password})});
    const data=await res.json();
    console.log('Registration response:',res.status,data);
    spinner.classList.remove('show');
    document.getElementById('regBtn').disabled=false;
    if (!res.ok) { showRegError('⚠ '+(data.error||'Registration failed.')); return; }
    console.log('Registration successful! User ID:',data.user?.id);
    document.getElementById('regFormContainer').style.display='none';
    document.getElementById('regSuccess').classList.add('show');
  } catch(e) {
    spinner.classList.remove('show');
    document.getElementById('regBtn').disabled=false;
    showRegError('⚠ Could not reach server.');
  }
}
function showRegError(msg) { const el=document.getElementById('regError'); el.textContent=msg; el.classList.add('show'); }
function logOut()           { document.getElementById('logoutModal').classList.add('show'); }
function closeLogoutModal() { document.getElementById('logoutModal').classList.remove('show'); }
function confirmLogout()    { clearToken(); sessionStorage.removeItem('loggedIn'); sessionStorage.removeItem('username'); showPage('loginPage'); document.getElementById('adminBtn').style.display='none'; }
document.addEventListener('keydown', e => {
  if (e.key!=='Enter') return;
  const active=document.querySelector('.app-page.active');
  if (!active) return;
  if (active.id==='loginPage')          handleLogin();
  if (active.id==='registerPage')       handleRegister();
  if (active.id==='forgotPasswordPage') handleForgotPassword();
  if (active.id==='resetPasswordPage')  handleResetPassword();
});

/* ══════════════════════════════════════════════════
   CHARTS
══════════════════════════════════════════════════ */
const DT = {
  key:        t=>new Date(t).toISOString().slice(0,10),
  dateShort:  t=>new Date(t).toLocaleDateString('en-PH',{timeZone:'Asia/Manila',month:'short',day:'numeric'}),
  monthKey:   t=>new Date(t).toISOString().slice(0,7),
  monthLabel: k=>{const[y,m]=k.split('-');return new Date(+y,+m-1).toLocaleDateString('en-PH',{month:'long',year:'numeric'});},
  weekStart:  t=>{const x=new Date(t);x.setDate(x.getDate()-x.getDay());x.setHours(0,0,0,0);return x;},
  weekKey:    t=>DT.key(DT.weekStart(t)),
  weekLabel:  k=>{const s=new Date(k);const e=new Date(s);e.setDate(s.getDate()+6);return `${DT.dateShort(s)}–${DT.dateShort(e)}`;},
  today:      ()=>DT.key(new Date()),
  ago:        n=>{const x=new Date();x.setDate(x.getDate()-n);return x;},
};
let readingsHistory={A:[],B:[]};

function groupByDay(arr) {
  const m={};
  arr.forEach(r=>{const k=DT.key(r.ts);if(!m[k])m[k]={items:[],total:0,anomalies:0};m[k].items.push(r);m[k].total+=r.consumption;m[k].anomalies+=r.anomaly?1:0;});
  return m;
}
function groupByWeek(byDay) {
  const m={};
  Object.entries(byDay).forEach(([dk,dd])=>{const wk=DT.weekKey(new Date(dk));if(!m[wk])m[wk]={days:{},total:0};m[wk].days[dk]=dd;m[wk].total+=dd.total;});
  return m;
}
function groupByMonth(byDay) {
  const m={};
  Object.entries(byDay).forEach(([dk,dd])=>{const mk=DT.monthKey(new Date(dk));if(!m[mk])m[mk]={days:{},total:0};m[mk].days[dk]=dd;m[mk].total+=dd.total;});
  return m;
}

let chartsSectionInited=false;
const cgAxis={
  x:{grid:{color:'rgba(45,63,84,0.5)'},ticks:{color:'#64748B',font:{family:'IBM Plex Mono',size:9}}},
  y:{beginAtZero:true,grid:{color:'rgba(45,63,84,0.5)'},ticks:{color:'#64748B',font:{family:'IBM Plex Mono',size:9}}}
};
const cgTT={callbacks:{title:items=>items[0].label,label:ctx=>` ${ctx.dataset.label}: ${ctx.formattedValue}`}};

function initChartsSection() {
  cgHourlyChart=new Chart(document.getElementById('cgHourlyChart').getContext('2d'),{type:'line',data:{labels:[],datasets:[{label:'m³',data:[],fill:true,borderColor:'#38BDF8',backgroundColor:'rgba(56,189,248,0.10)',tension:0.4,pointRadius:3,pointHoverRadius:6,pointBackgroundColor:'#38BDF8',pointBorderColor:'#1E2A3A',pointBorderWidth:2,borderWidth:2}]},options:{responsive:true,animation:{duration:400},scales:cgAxis,plugins:{legend:{display:false},tooltip:cgTT}}});
  cg30DayChart=new Chart(document.getElementById('cg30DayChart').getContext('2d'),{type:'line',data:{labels:[],datasets:[{label:'m³/day',data:[],fill:true,borderColor:'#06b6d4',backgroundColor:'rgba(6,182,212,0.10)',tension:0.4,pointRadius:2.5,pointHoverRadius:5,pointBackgroundColor:'#06b6d4',pointBorderColor:'#1E2A3A',pointBorderWidth:2,borderWidth:2}]},options:{responsive:true,animation:{duration:400},scales:cgAxis,plugins:{legend:{display:false},tooltip:cgTT}}});
  cgWeeklyChart=new Chart(document.getElementById('cgWeeklyChart').getContext('2d'),{type:'bar',data:{labels:[],datasets:[{label:'m³',data:[],backgroundColor:'rgba(167,139,250,0.55)',borderColor:'#a78bfa',borderWidth:2,borderRadius:5,borderSkipped:false}]},options:{responsive:true,animation:{duration:400},scales:cgAxis,plugins:{legend:{display:false},tooltip:cgTT}}});
  syncChartsSection();
}

function syncChartsSection() {
  const arr=readingsHistory[currentBuilding]||[];
  const byDay=groupByDay(arr),byWeek=groupByWeek(byDay),byMonth=groupByMonth(byDay);
  const dayKeys=Object.keys(byDay).sort().reverse();
  const weekKeys=Object.keys(byWeek).sort().reverse();
  const monthKeys=Object.keys(byMonth).sort().reverse();
  const todayKey=DT.today();
  const todayData=byDay[todayKey]||{items:[],total:0,anomalies:0};
  const monthData=byMonth[DT.monthKey(new Date())]||{days:{},total:0};
  document.getElementById('cgToday').innerText=todayData.total.toFixed(3)+' m³';
  document.getElementById('cgTodayReadings').innerText=todayData.items.length+' readings today';
  document.getElementById('cgMonthTotal').innerText=monthData.total.toFixed(3)+' m³';
  document.getElementById('cgMonthDays').innerText=Object.keys(monthData.days).length+' days recorded';
  const dateEl=document.getElementById('cgHourlyDate');
  if(dateEl) dateEl.textContent=new Date().toLocaleDateString('en-PH',{weekday:'short',month:'short',day:'numeric',year:'numeric'});
  const _now=new Date();
  const prevMonthDate=new Date(_now.getFullYear(),_now.getMonth()-1,1);
  const prevMonthKey=DT.monthKey(prevMonthDate);
  const prevMonthData=byMonth[prevMonthKey]||null;
  const prevMonthName=prevMonthDate.toLocaleDateString('en-PH',{month:'long',year:'numeric'});
  const prevLabelEl=document.getElementById('cgPrevMonthLabel');
  const prevTotalEl=document.getElementById('cgPrevMonthTotal');
  const prevDaysEl=document.getElementById('cgPrevMonthDays');
  const momEl=document.getElementById('cgMoMChange');
  const momSubEl=document.getElementById('cgMoMSub');
  if(prevLabelEl) prevLabelEl.textContent=prevMonthName;
  if(prevMonthData&&prevMonthData.total>0) {
    const prevTotal=prevMonthData.total;
    const prevDays=Object.keys(prevMonthData.days).length;
    if(prevTotalEl) prevTotalEl.textContent=prevTotal.toFixed(3)+' m³';
    if(prevDaysEl)  prevDaysEl.textContent=prevDays+' days recorded';
    const currTotal=monthData.total;
    if(momEl&&momSubEl) {
      if(currTotal>0) {
        const diff=currTotal-prevTotal,pct=((diff/prevTotal)*100).toFixed(1),up=diff>=0;
        momEl.textContent=(up?'▲ ':'▼ ')+Math.abs(pct)+'%';
        momEl.style.color=up?'var(--red)':'var(--green)';
        momSubEl.textContent=(up?'+':'')+diff.toFixed(3)+' m³ vs last month';
      } else { momEl.textContent='—'; momEl.style.color='var(--text-muted)'; momSubEl.textContent='no current month data yet'; }
    }
  } else {
    if(prevTotalEl) prevTotalEl.textContent='— m³';
    if(prevDaysEl)  prevDaysEl.textContent='no data for '+prevMonthName;
    if(momEl)       { momEl.textContent='—'; momEl.style.color='var(--text-muted)'; }
    if(momSubEl)    momSubEl.textContent='vs. previous month';
  }
  if(cgHourlyChart) {
    const hBins={};for(let i=0;i<24;i++)hBins[i]={m3:0};
    // Bin readings into PH calendar hours, NOT the browser's local-timezone hours.
    // Without this, a user opening the dashboard from a non-PH timezone (or a
    // device with a wrong clock) would see readings rolled into the wrong
    // hour buckets — e.g. a 9 AM PH reading appearing under "1 AM" or "9 PM".
    const phHourFmt = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Manila', hour: '2-digit', hour12: false
    });
    (todayData.items||[]).forEach(r=>{
      const phHourStr = phHourFmt.format(new Date(r.ts)); // '00' .. '23'
      const h = parseInt(phHourStr, 10);
      if (Number.isFinite(h) && h >= 0 && h <= 23) hBins[h].m3 += r.consumption;
    });
    cgHourlyChart.data.labels=Object.keys(hBins).map(h=>String(h).padStart(2,'0')+':00');
    cgHourlyChart.data.datasets[0].data=Object.values(hBins).map(v=>+v.m3.toFixed(3));
    cgHourlyChart.update();
  }
  if(cg30DayChart) {
    const slice=dayKeys.slice(0,30).reverse();
    cg30DayChart.data.labels=slice.map(k=>new Date(k).getDate());
    cg30DayChart.data.datasets[0].data=slice.map(k=>+(byDay[k]?.total||0).toFixed(2));
    cg30DayChart.update();
  }
  if(cgWeeklyChart) {
    const slice=weekKeys.slice(0,8).reverse();
    cgWeeklyChart.data.labels=slice.map(k=>DT.weekLabel(k).split('–')[0].trim());
    cgWeeklyChart.data.datasets[0].data=slice.map(k=>+(byWeek[k]?.total||0).toFixed(1));
    cgWeeklyChart.update();
  }
}

function pushToReadingsHistory(submeter,consumedM3,anomaly) {
  readingsHistory[submeter].push({ts:new Date().toISOString(),consumption:consumedM3,anomaly:anomaly});
  if(chartsSectionInited) syncChartsSection();
}

/* ══════════════════════════════════════════════════
   DASHBOARD STATE
══════════════════════════════════════════════════ */
let currentBuilding='A';
let buildings={
  A:{monthlyData:[],total:0,previous:0,currentDay:1,baseline:0},
  B:{monthlyData:[],total:0,previous:0,currentDay:1,baseline:0}
};
let monthlyHistory=[];
// Single-submeter system: only Submeter 1 (id=1) exists.
// `B` is intentionally left undefined so any `for (const b of ['A','B'])`
// loops that read `submetersMap[b]` will hit `undefined` and skip cleanly.
let submetersMap={A:1};

const commonOptions={
  responsive:true,animation:{duration:500},
  scales:{
    x:{grid:{color:'rgba(45,63,84,0.5)',lineWidth:1},ticks:{color:'#64748B',font:{family:'IBM Plex Mono',size:10}}},
    y:{beginAtZero:true,grid:{color:'rgba(45,63,84,0.5)',lineWidth:1},ticks:{color:'#64748B',font:{family:'IBM Plex Mono',size:10}}}
  },
  plugins:{legend:{labels:{color:'#8EA8C8',font:{family:'Syne',size:12}}}}
};

// ── Helpers for the bar chart's "above average = red" coloring ──
//   getBarColor returns Chart.js scriptable color callbacks. Each bar is
//   compared against the average of all currently-displayed bars; bars
//   exceeding the average render in warm red, normal bars in cyan.
const COLOR_NORMAL_FILL   = 'rgba(56,189,248,0.55)';
const COLOR_NORMAL_BORDER = '#38BDF8';
const COLOR_NORMAL_HOVER  = 'rgba(56,189,248,0.80)';
const COLOR_ABNORMAL_FILL   = 'rgba(248,113,113,0.65)';
const COLOR_ABNORMAL_BORDER = '#F87171';
const COLOR_ABNORMAL_HOVER  = 'rgba(248,113,113,0.85)';

function _consumptionAverage(values) {
  // Average of currently-displayed bars (>0 only — empty days don't dilute).
  if (!values || !values.length) return 0;
  const positive = values.filter(v => typeof v === 'number' && v > 0);
  if (!positive.length) return 0;
  const sum = positive.reduce((a, b) => a + b, 0);
  return sum / positive.length;
}

function _barFill(ctx) {
  const data = ctx?.chart?.data?.datasets?.[0]?.data || [];
  const avg  = _consumptionAverage(data);
  const v    = ctx.parsed?.y ?? data[ctx.dataIndex] ?? 0;
  return (avg > 0 && v > avg) ? COLOR_ABNORMAL_FILL : COLOR_NORMAL_FILL;
}
function _barBorder(ctx) {
  const data = ctx?.chart?.data?.datasets?.[0]?.data || [];
  const avg  = _consumptionAverage(data);
  const v    = ctx.parsed?.y ?? data[ctx.dataIndex] ?? 0;
  return (avg > 0 && v > avg) ? COLOR_ABNORMAL_BORDER : COLOR_NORMAL_BORDER;
}
function _barHover(ctx) {
  const data = ctx?.chart?.data?.datasets?.[0]?.data || [];
  const avg  = _consumptionAverage(data);
  const v    = ctx.parsed?.y ?? data[ctx.dataIndex] ?? 0;
  return (avg > 0 && v > avg) ? COLOR_ABNORMAL_HOVER : COLOR_NORMAL_HOVER;
}

// Chart.js plugin: draws a dashed horizontal line at the running average
// across the chart and writes the value at the right edge.
const averageLinePlugin = {
  id: 'averageLine',
  afterDatasetsDraw(chart) {
    const data = chart.data?.datasets?.[0]?.data || [];
    const avg  = _consumptionAverage(data);
    if (!avg || avg <= 0) return;
    const { ctx, chartArea: area, scales: { y } } = chart;
    if (!y) return;
    const yPx = y.getPixelForValue(avg);
    if (yPx == null || isNaN(yPx)) return;
    if (yPx < area.top || yPx > area.bottom) return;

    ctx.save();
    ctx.strokeStyle = '#FBBF24';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(area.left,  yPx);
    ctx.lineTo(area.right, yPx);
    ctx.stroke();
    ctx.setLineDash([]);

    const label = `Avg ${avg.toFixed(2)} m³`;
    ctx.font = '600 11px IBM Plex Mono, monospace';
    const tw = ctx.measureText(label).width + 12;
    const tx = area.right - tw - 4;
    const ty = Math.max(area.top + 2, yPx - 22);
    ctx.fillStyle = 'rgba(15,23,42,0.92)';
    ctx.strokeStyle = '#FBBF24';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(tx, ty, tw, 18, 4) : ctx.rect(tx, ty, tw, 18);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FBBF24';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, tx + 6, ty + 9);
    ctx.restore();
  }
};
if (typeof Chart !== 'undefined' && Chart.register) {
  Chart.register(averageLinePlugin);
}

// Daily bar chart: one bar per date, each bar = sum of that day's hourly readings
// Bars exceeding the running average render in red to flag abnormal usage.
const consumptionChart=new Chart(document.getElementById('consumptionChart').getContext('2d'),{
  type:'bar',
  data:{labels:[],datasets:[{
    label:'Daily Total (m³)',data:[],
    backgroundColor: _barFill,
    borderColor:     _barBorder,
    hoverBackgroundColor: _barHover,
    borderWidth:2,
    borderRadius:6,
    borderSkipped:false,
  }]},
  options:{
    ...commonOptions,
    scales:{
      ...commonOptions.scales,
      x:{...commonOptions.scales.x,
        ticks:{...commonOptions.scales.x.ticks,maxRotation:45,minRotation:0}
      },
      y:{...commonOptions.scales.y,suggestedMax:2,
        title:{display:true,text:'m³',color:'#64748B',font:{family:'IBM Plex Mono',size:10}}
      }
    },
    plugins:{
      ...commonOptions.plugins,
      tooltip:{callbacks:{
        title: items => 'Date: '+items[0].label,
        label: ctx => {
          const data = ctx.chart.data.datasets[0].data || [];
          const avg  = _consumptionAverage(data);
          const v    = ctx.parsed?.y ?? 0;
          const flag = (avg > 0 && v > avg) ? '  ⚠ ABOVE AVG' : '';
          return ` Daily total: ${ctx.formattedValue} m³${flag}`;
        },
        afterLabel: ctx => {
          const data = ctx.chart.data.datasets[0].data || [];
          const avg  = _consumptionAverage(data);
          return avg > 0 ? ` Average: ${avg.toFixed(3)} m³` : '';
        }
      }}
    }
  }
});
window.consumptionChartInstance=consumptionChart;

/* ═══════════════════════════════════════════════════════════════════
   Chart month-nav toolbar
   ───────────────────────────────────────────────────────────────────
   Lets the user view the consumption chart filtered to a specific
   calendar month (e.g. "April 2026" only) or the full timeline.
   - _chartFullDailyData : full sorted array of { iso, label, m3 } from API
   - _chartView          : either { mode: 'all' } or { mode: 'month', y, m }
   When the chart should redraw, call _chartRefreshView().
═══════════════════════════════════════════════════════════════════ */
let _chartFullDailyData = [];        // populated by loadReadingsHistoryFromAPI
let _chartView          = { mode: 'all' };

function _chartMonthLabel(y, m) {
  const MONTHS = ['January','February','March','April','May','June',
                  'July','August','September','October','November','December'];
  return MONTHS[m - 1] + ' ' + y;
}

function _chartAvailableMonths() {
  /* Returns sorted array of { y, m } for every month with data. */
  const set = new Set();
  for (const d of _chartFullDailyData) {
    if (!d.iso || d.iso.length < 7) continue;
    set.add(d.iso.slice(0, 7));     // 'YYYY-MM'
  }
  return [...set].sort().map(s => ({
    y: parseInt(s.slice(0, 4), 10),
    m: parseInt(s.slice(5, 7), 10),
  }));
}

function _chartRefreshView() {
  /* Apply current _chartView filter to the chart and refresh labels/data. */
  if (!consumptionChart || !_chartFullDailyData) return;
  let rows = _chartFullDailyData;
  let titleLabel = 'All time';

  if (_chartView.mode === 'month' && _chartView.y && _chartView.m) {
    const prefix = `${_chartView.y}-${String(_chartView.m).padStart(2, '0')}`;
    rows = rows.filter(d => d.iso.startsWith(prefix));
    titleLabel = _chartMonthLabel(_chartView.y, _chartView.m);
  } else if (_chartView.mode === 'all') {
    // For "All time", showing all bars from April + May + June + ... gets
    // unreadable.  Cap at the most recent 60 days to keep bars legible.
    if (rows.length > 60) rows = rows.slice(rows.length - 60);
  }

  consumptionChart.data.labels                 = rows.map(r => r.label);
  consumptionChart.data.datasets[0].data       = rows.map(r => r.m3);
  consumptionChart.update();
  updateAverageStatsKPI();

  const labelBtn = document.getElementById('chartMonthLabelBtn');
  if (labelBtn) labelBtn.textContent = titleLabel;
}
window._chartRefreshView = _chartRefreshView;

function chartShiftMonth(delta) {
  const months = _chartAvailableMonths();
  if (months.length === 0) return;
  let idx;
  if (_chartView.mode !== 'month') {
    // From "all time", jump to the most-recent month if going back, or earliest if going forward
    idx = delta < 0 ? months.length - 1 : 0;
  } else {
    idx = months.findIndex(x => x.y === _chartView.y && x.m === _chartView.m);
    if (idx === -1) idx = months.length - 1;
    idx += delta;
  }
  if (idx < 0) idx = 0;
  if (idx >= months.length) idx = months.length - 1;
  _chartView = { mode: 'month', y: months[idx].y, m: months[idx].m };
  _chartRefreshView();
  _chartCloseMonthMenu();
}
window.chartShiftMonth = chartShiftMonth;

function chartShowAllTime() {
  _chartView = { mode: 'all' };
  _chartRefreshView();
  _chartCloseMonthMenu();
}
window.chartShowAllTime = chartShowAllTime;

function chartToggleMonthMenu() {
  const menu = document.getElementById('chartMonthMenu');
  if (!menu) return;
  if (menu.style.display === 'block') { menu.style.display = 'none'; return; }
  // Build menu items (newest months first)
  const months = _chartAvailableMonths().reverse();
  if (months.length === 0) {
    menu.innerHTML = '<div style="padding:6px 12px;color:var(--text-muted,#64748b);font-size:11px;">No data yet</div>';
  } else {
    menu.innerHTML =
      `<div onclick="chartShowAllTime()" style="padding:6px 12px;cursor:pointer;
         color:var(--text-muted,#64748b);font-size:11px;border-bottom:1px solid rgba(255,255,255,.08);">All time</div>` +
      months.map(x =>
        `<div onclick="chartPickMonth(${x.y},${x.m})" style="padding:6px 12px;cursor:pointer;
           color:var(--text,#e2e8f0);font-size:11px;font-family:var(--font-mono,monospace);">
           ${_chartMonthLabel(x.y, x.m)}
         </div>`
      ).join('');
  }
  menu.style.display = 'block';
}
window.chartToggleMonthMenu = chartToggleMonthMenu;

function chartPickMonth(y, m) {
  _chartView = { mode: 'month', y, m };
  _chartRefreshView();
  _chartCloseMonthMenu();
}
window.chartPickMonth = chartPickMonth;

function _chartCloseMonthMenu() {
  const menu = document.getElementById('chartMonthMenu');
  if (menu) menu.style.display = 'none';
}

// Close menu on outside click
document.addEventListener('click', (e) => {
  if (!e.target.closest('#chartMonthMenu') &&
      !e.target.closest('#chartMonthLabelBtn')) {
    _chartCloseMonthMenu();
  }
});

// Updates the dashboard's "Avg / Abnormal days" KPI from the chart's data.
function updateAverageStatsKPI() {
  const data = consumptionChart.data?.datasets?.[0]?.data || [];
  const avg  = _consumptionAverage(data);
  const above = data.filter(v => typeof v === 'number' && v > 0 && avg > 0 && v > avg).length;
  const days  = data.filter(v => typeof v === 'number' && v > 0).length;
  const avgEl   = document.getElementById('avgDailyConsumption');
  const flagEl  = document.getElementById('abnormalDaysCount');
  if (avgEl)  avgEl.textContent  = avg > 0 ? avg.toFixed(3) + ' m³' : '— m³';
  if (flagEl) flagEl.textContent = above + ' / ' + days + ' days';
}
window.updateAverageStatsKPI = updateAverageStatsKPI;


function resetCharts() {
  consumptionChart.data.labels=[];consumptionChart.data.datasets[0].data=[];consumptionChart.update();
}

function switchBuilding(id) {
  // Single-submeter system: always operate on Submeter 1 (id='A').
  // Calls with 'B' are quietly redirected to 'A' so legacy code paths stay safe.
  id = 'A';
  saveCaptureToCache(currentBuilding);
  currentBuilding=id;
  const data=buildings[id];
  document.querySelectorAll('.submeter-btn').forEach(b=>b.classList.remove('active'));
  const btnA = document.getElementById('btn-A'); if (btnA) btnA.classList.add('active');
  const lbl = document.getElementById('active-bldg-label');
  if (lbl) lbl.textContent='Monitoring: Submeter 1';
  const camLbl=document.getElementById('camActiveLabel');
  if(camLbl) camLbl.textContent='Submeter 1';
  document.getElementById('totalConsumption').innerText=data.total.toFixed(3)+' m³';
  const todayM3 = +(data.todayTotal || 0);
  document.getElementById('dailyConsumption').innerText = todayM3.toFixed(3) + ' m³';
  const dlEl2=document.getElementById('dailyLiters');
  if (dlEl2) dlEl2.innerText = (todayM3 * 1000).toFixed(0) + ' L today';
  resetCharts();
  data.monthlyData.forEach((val,i)=>{
    consumptionChart.data.labels.push('Day '+(i+1));consumptionChart.data.datasets[0].data.push(val);
  });
  consumptionChart.update();
  updateAverageStatsKPI();
  reconnectCameraForBuilding(id);
  loadDashRecommendations();
  if(chartsSectionInited) syncChartsSection();
  // Re-render history if that page is currently visible
  if(document.getElementById('historySection').classList.contains('active')) renderHistory();
}


/* ── Load readings history from DB ── */
// Specific PH calendar dates whose consumption bars should NOT be drawn.
// Empty by default — if you ever need to suppress a phantom date again,
// add 'YYYY-MM-DD' strings here.
const CHART_EXCLUDE_DATES = new Set([
  // e.g. '2026-05-01',
]);

function _phDateKeyFromIso(iso) {
  // Returns 'YYYY-MM-DD' in Asia/Manila for an ISO timestamp string.
  const d = new Date(iso);
  // toLocaleDateString with en-CA gives YYYY-MM-DD format
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
}

async function loadReadingsHistoryFromAPI() {
  try {
    // Load readings for each submeter, sorted oldest first
    for(const bldg of ['A','B']) {
      const subId=submetersMap[bldg];
      if(!subId) continue;
      const res=await apiFetch(`/api/readings/?submeter_id=${subId}&limit=5000`);
      if(!res.ok) continue;
      const readings=await res.json();
      if(!readings.length) continue;

      // Sort oldest first
      readings.sort((a,b)=>new Date(a.reading_time)-new Date(b.reading_time));

      // Populate the big "Meter Reading" badge at the center of the meter
      // ring with the LATEST reading. Keeps the value persistently visible
      // even if the device goes offline later — only an actual new capture
      // should overwrite this.
      const latest = readings[readings.length - 1];
      const latestVal = parseFloat(latest.ocr_value);
      if (Number.isFinite(latestVal) && latestVal > 0) {
        const mrd = document.getElementById('meterReadingDisplay');
        if (mrd) mrd.textContent = latestVal.toFixed(3);
        const ael = document.getElementById('aiEdgeLastValue');
        if (ael) ael.textContent = latestVal.toFixed(3) + ' m³';
      }

      // Calculate consumption deltas and group by PH date for bar chart
      let prevReading=null;
      const dailyTotals={};   // { 'May 3': 1.234, ... }   display labels
      const dateKeys={};      // { 'May 3': '2026-05-03' } for sorting
      readings.forEach(r=>{
        const val=parseFloat(r.ocr_value);
        if(isNaN(val)||val<=0) return;
        let consumption=0;
        if(prevReading!==null && val>prevReading) {
          consumption=parseFloat((val-prevReading).toFixed(4));
          if(consumption>50) consumption=0;
        }
        readingsHistory[bldg].push({ts:r.reading_time,reading:val,consumption:consumption,anomaly:false});
        if(consumption>0) {
          // Group into PH calendar date for daily bar chart
          const phDateKey = _phDateKeyFromIso(r.reading_time);   // 'YYYY-MM-DD'
          // Skip explicitly-excluded dates (phantom test readings)
          if (CHART_EXCLUDE_DATES.has(phDateKey)) {
            prevReading = val;
            return;
          }
          const phDateLabel = new Date(r.reading_time).toLocaleDateString('en-PH',{
            timeZone:'Asia/Manila', month:'short', day:'numeric'
          });
          dailyTotals[phDateLabel] = (dailyTotals[phDateLabel]||0) + consumption;
          dateKeys[phDateLabel]    = phDateKey;
        }
        prevReading=val;
      });

      // Rebuild bar chart with daily totals (one bar per date)
      consumptionChart.data.labels = [];
      consumptionChart.data.datasets[0].data = [];
      // Sort by the YYYY-MM-DD key (lexicographic == chronological)
      const sortedLabels = Object.keys(dailyTotals).sort((a,b) => {
        const ka = dateKeys[a] || '';
        const kb = dateKeys[b] || '';
        return ka.localeCompare(kb);
      });

      // Store the FULL daily dataset so the month-nav toolbar can filter it
      // on demand without re-fetching readings.  Each entry is keyed by an
      // ISO date string so we can group by month.
      _chartFullDailyData = sortedLabels.map(displayLabel => ({
        iso:    dateKeys[displayLabel] || '',     // 'YYYY-MM-DD'
        label:  displayLabel,                     // 'May 3'
        m3:     parseFloat(dailyTotals[displayLabel].toFixed(3)),
      }));
      _chartRefreshView();

      // Set _lastPolledValue so live polling continues from the latest reading
      const latestReading=parseFloat(readings[readings.length-1].ocr_value);
      if(!isNaN(latestReading)&&latestReading>0) {
        _lastPolledValue[bldg]=latestReading;
        ocrPreviousValue[bldg]=latestReading;
        buildings[bldg].previous=latestReading;
      }
    }

    // Load daily/monthly consumption totals from DB
    const resD=await apiFetch('/api/consumption/summary');
    if(resD.ok){
      const summary=await resD.json();
      summary.forEach(s=>{
        const sub=s.type==='A'?'A':'B';
        // bldg.total tracks the MONTH total (used by other UI bits).
        // We DO NOT use it for "Today's Usage" — that's a separate value.
        buildings[sub].total      = s.month_m3 || 0;
        buildings[sub].todayTotal = s.today_m3 || 0;
        if(s.daily_totals&&Array.isArray(s.daily_totals)){
          _dailyTotals[sub]=s.daily_totals.map(d=>d.total||0);
        }
      });
      // Update KPIs for current submeter — Today's Usage and Month Total are DIFFERENT.
      const cur = buildings[currentBuilding];
      const todayM3 = +(cur.todayTotal || 0);
      const monthM3 = +(cur.total      || 0);
      document.getElementById('totalConsumption').innerText = monthM3.toFixed(3) + ' m³';
      document.getElementById('dailyConsumption').innerText = todayM3.toFixed(3) + ' m³';
      const dlEl = document.getElementById('dailyLiters');
      if (dlEl) dlEl.innerText = (todayM3 * 1000).toFixed(0) + ' L today';
    }
    if(chartsSectionInited) syncChartsSection();
  } catch(e){ console.error('[HydraTrack] Failed to load readings history:',e); }
}

function processReading(prev,current) {
  const bldg=buildings[currentBuilding];
  const consumedM3=parseFloat((current-prev).toFixed(4));
  if(consumedM3<0) return;
  if(consumedM3<0.0001) return;
  if(consumedM3>50) return;
  const consumedLiters=consumedM3*1000;

  // Reset today's running total at PH midnight — keeps the KPI correct
  // even if the dashboard stays open across midnight.
  const todayKey = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  if (bldg._todayKey && bldg._todayKey !== todayKey) {
    bldg.todayTotal = 0;
  }
  bldg._todayKey = todayKey;

  // bldg.total = month total; bldg.todayTotal = today's running total.
  bldg.total      = (bldg.total || 0)      + consumedM3;
  bldg.todayTotal = (bldg.todayTotal || 0) + consumedM3;

  document.getElementById('dailyConsumption').innerText = bldg.todayTotal.toFixed(3) + ' m³';
  const dlEl = document.getElementById('dailyLiters');
  if (dlEl) dlEl.innerText = (bldg.todayTotal * 1000).toFixed(0) + ' L today';
  document.getElementById('totalConsumption').innerText = bldg.total.toFixed(3) + ' m³';
  document.getElementById('percentageChange').innerText='Meter: '+current.toFixed(3)+' m³  |  +'+consumedM3.toFixed(3)+' m³ ('+consumedLiters.toFixed(0)+' L)';
  // Update today's bar in the daily chart (group by date, not time).
  // We update the FULL dataset (_chartFullDailyData) so that the month-nav
  // toolbar's filtered view stays consistent.  Direct chart manipulation
  // would only patch the currently-visible filter view.
  const todayLabel = new Date().toLocaleDateString('en-PH',{timeZone:'Asia/Manila',month:'short',day:'numeric'});
  const todayIso   = new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Manila'});  // 'YYYY-MM-DD'
  if (typeof _chartFullDailyData !== 'undefined' && Array.isArray(_chartFullDailyData)) {
    const existing = _chartFullDailyData.find(d => d.iso === todayIso);
    if (existing) {
      existing.m3 = parseFloat((existing.m3 + consumedM3).toFixed(3));
    } else {
      _chartFullDailyData.push({ iso: todayIso, label: todayLabel,
                                  m3: parseFloat(consumedM3.toFixed(3)) });
      _chartFullDailyData.sort((a, b) => a.iso.localeCompare(b.iso));
    }
    _chartRefreshView();    // re-applies current filter (all-time / month)
  } else {
    // Fallback: chart not yet initialised, do direct update
    const existingIdx = consumptionChart.data.labels.indexOf(todayLabel);
    if(existingIdx >= 0) {
      consumptionChart.data.datasets[0].data[existingIdx] = parseFloat(
        ((consumptionChart.data.datasets[0].data[existingIdx]||0) + consumedM3).toFixed(3)
      );
    } else {
      consumptionChart.data.labels.push(todayLabel);
      consumptionChart.data.datasets[0].data.push(parseFloat(consumedM3.toFixed(3)));
    }
    consumptionChart.update();
    updateAverageStatsKPI();
  }
  // Live "latest reading" row on the dashboard
  try {
    const lrEl = document.getElementById('latestReadingRow');
    const lrV  = document.getElementById('latestReadingVal');
    const lrD  = document.getElementById('latestReadingDelta');
    const lrT  = document.getElementById('latestReadingTime');
    if (lrEl) lrEl.style.display = 'flex';
    if (lrV) lrV.textContent = current.toFixed(3) + ' m³';
    if (lrD) lrD.textContent = '+' + consumedM3.toFixed(3) + ' m³ (' + consumedLiters.toFixed(0) + ' L)';
    if (lrT) lrT.textContent = phTime();
  } catch {}
  bldg.monthlyData.push(consumedM3);bldg.currentDay++;
  buildings[currentBuilding].previous=current;
  pushToReadingsHistory(currentBuilding,consumedM3,false);
  saveReadingToDB(current,currentBuilding);
}

async function saveReadingToDB(ocrValue,bldg) {
  try {
    const subId=submetersMap[bldg]||1;
    await apiFetch('/api/readings/ingest',{method:'POST',body:JSON.stringify({submeter_id:subId,ocr_value:ocrValue})});
  } catch(e){}
}

/* ══════════════════════════════════════════════════
   ESP32 CAMERA STREAMING
══════════════════════════════════════════════════ */
let streamRetryTimers={A:null,B:null};
let ocrIntervals={A:null,B:null};
let ocrPreviousValue={};
let streamActiveFlags={A:false,B:false};
let buildingIPs={A:'',B:''};
let cameraMode={A:'ai_edge',B:'ai_edge'};
let captureCache={
  A:{src:'',timestamp:'',ocrText:'',ocrDisplay:'none'},
  B:{src:'',timestamp:'',ocrText:'',ocrDisplay:'none'}
};

function getESP32IP()         { return document.getElementById('esp32IpInput'+currentBuilding).value.trim(); }
function connectESP32()       { connectESP32Dual(currentBuilding); }
function disconnectESP32()    { disconnectESP32Dual(currentBuilding); }

async function loadDeviceIPsFromAPI() {
  try {
    const res=await apiFetch('/api/devices/');
    if(!res.ok) return;
    const devices=await res.json();
    if(!devices.length) return;
    const subRes=await apiFetch('/api/devices/submeters/');
    if(!subRes.ok) return;
    const subs=await subRes.json();
    subs.forEach(s=>{
      const key=s.type==='A'?'A':'B';
      submetersMap[key]=s.id;
      if(s.baseline) buildings[key].baseline=s.baseline;
    });
    devices.forEach((dev,idx)=>{
      const key=idx===0?'A':'B';
      if(dev.ip_address){
        buildingIPs[key]=dev.ip_address;
        const inp=document.getElementById('esp32IpInput'+key);
        if(inp) inp.value=dev.ip_address;
      }
    });
    if(devices.length===1 && devices[0].ip_address){
      buildingIPs['A']=devices[0].ip_address;
      const inpA=document.getElementById('esp32IpInputA');
      if(inpA) inpA.value=devices[0].ip_address;
    }
    const sbA=document.getElementById('sidebarIpA'); if(sbA&&buildingIPs['A']) sbA.value=buildingIPs['A'];
    const sbB=document.getElementById('sidebarIpB'); if(sbB&&buildingIPs['B']) sbB.value=buildingIPs['B'];
    // Load baselines
    try {
      const bRes=await apiFetch('/api/consumption/baseline');
      if(bRes.ok){
        const baselines=await bRes.json();
        baselines.forEach(b=>{
          const key=b.type==='A'?'A':'B';
          buildings[key].baseline=b.baseline||0;
          const inp=document.getElementById('baselineInput'+key);
          if(inp) inp.value=b.baseline||0;
        });
      }
    } catch(e){}
  } catch(e){}
}

function saveAndReconnectIP() {
  applyDeviceSettings();
}

// openDeviceSettings/closeDeviceSettings redefined in v3 additions
async function applyDeviceSettings() {
  for(const bldg of ['A','B']){
    const inp=document.getElementById('esp32IpInput'+bldg);
    const ip=inp?inp.value.trim():'';
    if(ip){
      buildingIPs[bldg]=ip;
      const sb=document.getElementById('sidebarIp'+bldg);if(sb)sb.value=ip;
      saveDeviceIPtoDB(bldg,ip);
    }
    // Save baseline
    const blInp=document.getElementById('baselineInput'+bldg);
    if(blInp){
      const baseline=parseFloat(blInp.value)||0;
      buildings[bldg].baseline=baseline;
      const subId=submetersMap[bldg];
      if(subId){
        try { await apiFetch('/api/consumption/baseline',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({submeter_id:subId,baseline:baseline})}); } catch(e){}
      }
    }
  }
  closeDeviceSettings();
  captureFromESP32();
  refreshAIEdgeStatus();
}

function quickConnect(bldg) {
  const sidebarInput = document.getElementById('sidebarIp'+bldg);
  const ip = sidebarInput ? sidebarInput.value.trim() : '';
  if(!ip) { alert('Enter the ESP32 IP address first.'); return; }
  document.getElementById('esp32IpInput'+bldg).value = ip;
  buildingIPs[bldg] = ip;
  switchBuilding(bldg);
  saveDeviceIPtoDB(bldg, ip);
  // Don't start MJPEG stream — trigger AI capture instead
  captureFromESP32();
  refreshAIEdgeStatus();
}

function setCameraMode(bldg,mode) {
  cameraMode[bldg]=mode;
  const aiBtn=document.getElementById('camModeAI'+bldg);
  const plainBtn=document.getElementById('camModePlain'+bldg);
  if(aiBtn)    aiBtn.style.background=mode==='ai_edge'?'rgba(56,189,248,0.3)':'var(--bg3)';
  if(plainBtn) plainBtn.style.background=mode==='plain'?'rgba(56,189,248,0.3)':'var(--bg3)';
  const ocrCard=document.getElementById('aiEdgeStatusCard');
  if(ocrCard&&bldg===currentBuilding) ocrCard.style.display=mode==='ai_edge'?'':'none';
  if(streamActiveFlags[bldg]){
    const ip=buildingIPs[bldg]||document.getElementById('esp32IpInput'+bldg)?.value.trim();
    if(ip) startDualStream(bldg,ip);
  }
}

function autoConnectAllCameras() {
  setTimeout(()=>{
    ['A','B'].forEach(bldg=>{
      const ipInput=document.getElementById('esp32IpInput'+bldg);
      const ip=ipInput?ipInput.value.trim():buildingIPs[bldg];
      if(ip){buildingIPs[bldg]=ip;}
    });
    // Don't start MJPEG stream — only AI capture polling
    startAutoCapture();
  },800);
}

function reconnectCameraForBuilding(buildingId) {
  const names={A:'Submeter 1',B:'Submeter 1'};
  const other=buildingId==='A'?'B':'A';
  const lbl=document.getElementById('camActiveLabel');
  if(lbl) lbl.textContent=names[buildingId]||buildingId;
  // The dual-submeter UI is gone (single-submeter setup); these legacy
  // elements may not exist anymore. Use safe null-checks instead of bare
  // .style.display assignments that throw "Cannot read property 'style'
  // of null" and halt subsequent JS execution.
  const _setDisp = (id, v) => { const el = document.getElementById(id); if (el) el.style.display = v; };
  _setDisp('cameraWrapper'+buildingId, '');
  _setDisp('cameraWrapper'+other, '');
  const ipLbl=document.getElementById('ipBuildingLabel');
  if(ipLbl) ipLbl.textContent='('+names[buildingId]+')';
  _setDisp('camStatus'+buildingId, '');
  _setDisp('camStatus'+other, 'none');
  _setDisp('ocrValueDisplay'+buildingId, '');
  _setDisp('ocrValueDisplay'+other, 'none');
  const capImg=document.getElementById('captureImg');
  const capPh=document.getElementById('capturePlaceholder');
  const capTs=document.getElementById('captureTimestamp');
  const ocrBadge=document.getElementById('captureOcrBadge');
  const cache=captureCache[buildingId];
  if(cache&&cache.src){
    if(capImg){capImg.src=cache.src;capImg.style.display='block';}
    if(capPh) capPh.style.display='none';
    if(capTs) capTs.textContent=cache.timestamp;
    if(ocrBadge){ocrBadge.textContent=cache.ocrText;ocrBadge.style.display=cache.ocrDisplay;}
  } else {
    if(capImg) capImg.style.display='none';
    if(capPh) capPh.style.display='block';
    if(capTs) capTs.textContent='';
    if(ocrBadge) ocrBadge.style.display='none';
  }
  // Update AI edge status card visibility
  const ocrCard=document.getElementById('aiEdgeStatusCard');
  if(ocrCard) ocrCard.style.display=cameraMode[buildingId]==='ai_edge'?'':'none';
}

function connectESP32Dual(bldg) {
  const ip=document.getElementById('esp32IpInput'+bldg).value.trim();
  if(!ip){alert('Enter the ESP32-CAM IP for Submeter '+(bldg==='A'?'1':'2'));return;}
  buildingIPs[bldg]=ip;
  // Save IP to DB
  saveDeviceIPtoDB(bldg,ip);
  startDualStream(bldg,ip);
}

async function saveDeviceIPtoDB(bldg,ip) {
  try {
    const res=await apiFetch('/api/devices/');
    if(!res.ok) return;
    const devices=await res.json();
    const idx=bldg==='A'?0:1;
    if(devices[idx]) await apiFetch(`/api/devices/${devices[idx].id}`,{method:'PUT',body:JSON.stringify({ip_address:ip})});
  } catch(e){}
}

function startDualStream(bldg,ip) {
  const img=document.getElementById('esp32Stream'+bldg);
  const status=document.getElementById('camStatus'+bldg);
  const offline=document.getElementById('camOfflineMsg'+bldg);
  const connBtn=document.getElementById('camConnectBtn'+bldg);
  const stopBtn=document.getElementById('camStopBtn'+bldg);
  if(streamRetryTimers[bldg]){clearTimeout(streamRetryTimers[bldg]);streamRetryTimers[bldg]=null;}
  streamActiveFlags[bldg]=true;
  const mode=cameraMode[bldg]||'ai_edge';
  const streamPort=mode==='plain'?81:80;
  const streamUrl=`/api/proxy/stream?ip=${ip}&port=${streamPort}&t=${Date.now()}`;
  status.innerHTML='🟡 Connecting…';status.className='cam-status-pill cam-status-connecting';
  img.style.display='none';offline.style.display='block';
  offline.textContent=`Connecting to http://${ip}:${streamPort}/stream…`;
  if(connBtn) connBtn.style.display='none';
  if(stopBtn) stopBtn.style.display='inline-block';
  img.crossOrigin='anonymous';img.src=streamUrl;
  img.onload=()=>{
    offline.style.display='none';img.style.display='block';
    status.innerHTML='⬤ Live';status.className='cam-status-pill cam-status-live';
    if(connBtn) connBtn.style.display='none';
    if(stopBtn) stopBtn.style.display='inline-block';
    startOCRDual(bldg,ip);
  };
  img.onerror=()=>{
    if(!streamActiveFlags[bldg]) return;
    status.innerHTML='⬤ Error';status.className='cam-status-pill cam-status-offline';
    offline.style.display='block';
    offline.textContent=`❌ Cannot reach ESP32 at ${ip}:${streamPort} — check IP and click Connect.`;
    img.style.display='none';
    if(connBtn) connBtn.style.display='inline-block';
    if(stopBtn) stopBtn.style.display='none';
    streamActiveFlags[bldg]=false;
    streamRetryTimers[bldg]=setTimeout(()=>{startDualStream(bldg,ip);},5000);
  };
}

function disconnectESP32Dual(bldg) {
  streamActiveFlags[bldg]=false;
  if(streamRetryTimers[bldg]){clearTimeout(streamRetryTimers[bldg]);streamRetryTimers[bldg]=null;}
  stopOCRDual(bldg);
  const img=document.getElementById('esp32Stream'+bldg);
  const status=document.getElementById('camStatus'+bldg);
  const offline=document.getElementById('camOfflineMsg'+bldg);
  const connBtn=document.getElementById('camConnectBtn'+bldg);
  const stopBtn=document.getElementById('camStopBtn'+bldg);
  img.src='';img.style.display='none';
  offline.style.display='block';offline.textContent='📡 Camera Offline — click ▶ Connect to start stream';
  status.innerHTML='⬤ Offline';status.className='cam-status-pill cam-status-offline';
  if(connBtn) connBtn.style.display='inline-block';
  if(stopBtn) stopBtn.style.display='none';
}

function startOCRDual(bldg,ip) { const badge=document.getElementById('ocrModeBadge'+bldg); if(badge) badge.style.display='inline'; }
function stopOCRDual(bldg) { if(ocrIntervals[bldg]){clearInterval(ocrIntervals[bldg]);ocrIntervals[bldg]=null;} const badge=document.getElementById('ocrModeBadge'+bldg); if(badge) badge.style.display='none'; }
function stopOCR() { stopOCRDual('A');stopOCRDual('B'); }

function simulateLiveReading(btn) {
  const bldg=currentBuilding;
  const history=readingsHistory[bldg];
  const lastEntry=history[history.length-1];
  // Use actual ESP32 reading if available, otherwise use last known
  const lastReading=_lastPolledValue[bldg]||(lastEntry?(lastEntry.reading||2181):(bldg==='A'?2181:540));
  const delta=+(0.005+Math.random()*0.05).toFixed(4);
  const newReading=+(lastReading+delta).toFixed(4);
  history.push({ts:new Date().toISOString(),reading:newReading,consumption:delta,anomaly:false});
  const prev=buildings[bldg].previous||lastReading;
  buildings[bldg].previous=newReading;
  _lastPolledValue[bldg]=newReading;
  ocrPreviousValue[bldg]=newReading;
  processReading(prev,newReading);
  syncChartsSection();
  if(btn){const orig=btn.innerHTML;btn.innerHTML='✅ +'+delta.toFixed(4)+' m³';btn.style.background='var(--green)';btn.style.color='var(--bg)';setTimeout(()=>{btn.innerHTML=orig;btn.style.background='';btn.style.color='';},1500);}
}

function preInitChartsIfNeeded() {
  if(!chartsSectionInited){initChartsSection();chartsSectionInited=true;}
  syncChartsSection();
}

function showDashPage(id) {
  document.querySelectorAll('#dashboardPage .page').forEach(p=>p.classList.remove('active'));
  document.getElementById(id).classList.add('active');
  if(id==='historySection') renderHistory();
  if(id==='chartsSection'){if(!chartsSectionInited){initChartsSection();chartsSectionInited=true;}else syncChartsSection();}
  if(id==='recommendSection') loadAIRecommendations();
}

/* ══════════════════════════════════════════════════
   AI RECOMMENDATIONS
══════════════════════════════════════════════════ */
async function loadDashRecommendations() {
  const panel=document.getElementById('dashRecoPanel');
  const content=document.getElementById('dashRecoContent');
  if(!panel||!content) return;
  panel.style.display=''; // Always show

  const bldg=buildings[currentBuilding];
  
  const statusEl=document.getElementById('deviceStatusDisplay');
  const statusText=statusEl?statusEl.textContent.trim():'';
  const isOffline=statusText.toLowerCase().includes('offline')||statusText.toLowerCase().includes('connecting');
  const errorEl=document.getElementById('aiEdgeError');
  const errorText=errorEl?errorEl.textContent.trim():'';
  const hasError=errorText&&errorText!=='—'&&errorText!=='no error';
  const ocrBadge=document.getElementById('captureOcrBadge');
  const ocrText=ocrBadge?ocrBadge.textContent:'';
  const hasReadingError=ocrText.includes('⚠')||ocrText.includes('No AI result')||ocrText.includes('Invalid');

  let situation='';let cssClass='ok';
  if(isOffline){situation+=`ESP device for Submeter ${currentBuilding==='A'?'1':'2'} is OFFLINE. Status: "${statusText}". `;cssClass='warn';}
  if(hasError){situation+=`Device error: "${errorText}". `;cssClass='warn';}
  if(hasReadingError){situation+=`Camera reading issue: "${ocrText}". `;cssClass='warn';}
  if(!situation){situation=`System running normally. Submeter ${currentBuilding==='A'?'1':'2'} active. Total: ${bldg.total.toFixed(3)} m³. `;cssClass='ok';}

  if(isOffline){
    content.innerHTML='<div class="reco-ai-item warn">⚠ Device offline. Check WiFi and power.</div><div class="reco-ai-item">Verify ESP IP in Device Settings.</div><div class="reco-ai-item">Ensure ESP bridge is running.</div><div class="reco-ai-loading">🤖 Getting AI analysis…</div>';
  } else if(hasReadingError){
    content.innerHTML='<div class="reco-ai-item warn">⚠ Camera could not read meter.</div><div class="reco-ai-item">Wait for next cycle (10s).</div><div class="reco-ai-loading">🤖 Getting AI analysis…</div>';
  } else {
    content.innerHTML='<div class="reco-ai-item ok">✅ System operating normally.</div><div class="reco-ai-loading">🤖 Loading tips…</div>';
  }

  try {
    const prompt=`You are an AI assistant for a university water monitoring system (BSU-Lipa). Uses ESP32-CAM with AI-on-the-Edge firmware to read digital water meter counters. Current: ${situation} Give exactly 4 brief recommendations (1 short sentence each, max 15 words). If offline: troubleshooting. If reading error: camera/meter checks. If normal: water conservation tips. Plain text, one per line, no numbering.`;
    const html=await callClaudeAPI(prompt);
    const lines=html.replace(/<[^>]+>/g,'').split('\n').map(s=>s.trim()).filter(s=>s.length>10).slice(0,4);
    if(lines.length>0){content.innerHTML=lines.map((l,i)=>`<div class="reco-ai-item ${i===0?cssClass:''}">${l}</div>`).join('');}
  } catch(e){
    const loadingEl=content.querySelector('.reco-ai-loading');
    if(loadingEl) loadingEl.remove();
  }
}

async function loadAIRecommendations() {
  const panel=document.querySelector('.reco-panel');
  if(!panel) return;
  try {
    const bldg=buildings[currentBuilding];
    
    panel.innerHTML='<h2>🤖 AI Recommendations</h2><div class="reco-ai-loading">Analyzing your data…</div>';
    const prompt=leakCount>0
      ?`Water monitoring: Submeter ${currentBuilding}, total ${bldg.total.toFixed(3)} m³, ${leakCount} leaks. Give 6 detailed recommendations. HTML with <ul><li>.`
      :`Water monitoring: Submeter ${currentBuilding}, total ${bldg.total.toFixed(3)} m³, no leaks. Give 6 water conservation recommendations. HTML with <ul><li>.`;
    const html=await callClaudeAPI(prompt);
    panel.innerHTML='<h2>🤖 AI Recommendations</h2>'+html;
  } catch(e){
    // Keep existing content on error
  }
}

function openAIRecommendModal() {
  document.getElementById('aiRecommendModal').classList.add('show');
  document.getElementById('aiLoading').style.display='flex';
  document.getElementById('aiContent').innerHTML='';
  const bldg=buildings[currentBuilding];
  
  callClaudeAPI(`Water monitoring system alert for Submeter ${currentBuilding}. Total consumption: ${bldg.total.toFixed(2)} m³. Leak events: ${leakCount}. Provide recommendations in HTML with <h3> headings and <ul><li> items.`)
    .then(html=>{document.getElementById('aiLoading').style.display='none';document.getElementById('aiContent').innerHTML=html;})
    .catch(e=>{document.getElementById('aiLoading').style.display='none';document.getElementById('aiContent').innerHTML='<div class="ai-error">⚠ AI unavailable: '+e.message+'</div>';});
}
function closeAIRecommendModal() { document.getElementById('aiRecommendModal').classList.remove('show'); }

async function callClaudeAPI(prompt) {
  const res=await apiFetch('/api/ai/recommend',{method:'POST',body:JSON.stringify({prompt})});
  if(!res.ok) throw new Error('API error '+res.status);
  const data=await res.json();
  return data.result||'';
}


/* ═══════════════════════════════════════════════════════════════════════
   HYDRATRACK PATCH v2
   Apply by replacing/adding the following sections in hydratrack.js:

   1.  renderHistory / renderHistoryMonths / openHistoryDayView (REPLACE)
   2.  buildDailyPDFDoc   → pulls 24-h DB readings (REPLACE)
   3.  buildMonthlyPDFDoc → pulls day-by-day from DB (REPLACE)
   4.  manualCapture      → new function (ADD)
   5.  hourly auto-capture interval (REPLACE simulation block at end)
   ═══════════════════════════════════════════════════════════════════════ */


/* ══════════════════════════════════════════════════
   1. HISTORY — Month accordion + Day drill-down
══════════════════════════════════════════════════ */

async function renderHistory() { await renderHistoryMonths(); }

async function renderHistoryMonths() {
  const monthView = document.getElementById('historyMonthView');
  const dayView   = document.getElementById('historyDayView');
  const ul        = document.getElementById('historyMonthList');
  const empty     = document.getElementById('historyEmpty');
  if (!monthView || !ul) return;

  if (dayView)  dayView.style.display  = 'none';
  monthView.style.display = '';
  ul.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:24px">⏳ Loading history…</div>';
  if (empty) empty.style.display = 'none';

  // Populate submeter filter (once) — single submeter only
  const filterEl = document.getElementById('historySubmeterFilter');
  if (filterEl && filterEl.options.length === 1) {
    const subId = submetersMap['A'];
    if (subId) {
      const opt = document.createElement('option');
      opt.value  = subId;
      opt.textContent = 'Submeter 1';
      filterEl.appendChild(opt);
    }
  }
  const filterVal = filterEl ? filterEl.value : 'all';

  try {
    const url = filterVal !== 'all'
      ? `/api/consumption/history/months?submeter_id=${filterVal}`
      : '/api/consumption/history/months';
    const res = await apiFetch(url);
    if (!res.ok) throw new Error('API ' + res.status);
    const data = await res.json();

    ul.innerHTML = '';
    let hasAny = false;

    data.forEach(subData => {
      if (!subData.months || !subData.months.length) return;
      hasAny = true;

      const lbl = document.createElement('li');
      lbl.style.cssText = 'color:var(--text-muted);font-size:10px;font-weight:700;letter-spacing:.1em;padding:16px 0 6px;text-transform:uppercase;font-family:var(--font-mono);';
      lbl.textContent   = '📟 Submeter 1';
      ul.appendChild(lbl);

      subData.months.forEach(m => {
        const li = document.createElement('li');
        li.className   = 'history-item';
        li.style.cursor = 'pointer';
        li.innerHTML = `
          <div class="history-meta" style="flex:1;">
            <span class="history-label">📅 ${m.month_name}</span>
            <span class="history-stats">
              ${m.days_with_data} day${m.days_with_data !== 1 ? 's' : ''} recorded
              &nbsp;·&nbsp; Total: <strong style="color:var(--cyan)">${m.total_m3.toFixed(3)} m³</strong>
              &nbsp;(${(m.total_m3 * 1000).toFixed(0)} L)
            </span>
          </div>
          <span style="font-size:18px;color:var(--text-muted);padding-left:8px;">›</span>`;
        li.addEventListener('click', () =>
          openHistoryDayView(subData.submeter_id, m.year, m.month, m.month_name)
        );
        ul.appendChild(li);
      });
    });

    if (!hasAny) {
      ul.innerHTML = '';
      if (empty) { empty.style.display = 'block'; empty.textContent = 'No history yet.'; }
    }
  } catch (e) {
    console.error('[History] load months:', e);
    ul.innerHTML = '<div style="color:var(--text-muted);padding:24px;text-align:center;">Failed to load — try refreshing.</div>';
  }
}

async function openHistoryDayView(submeterId, year, month, monthName) {
  const monthView = document.getElementById('historyMonthView');
  const dayView   = document.getElementById('historyDayView');
  const titleEl   = document.getElementById('historyDayTitle');
  const summaryEl = document.getElementById('historyDaySummary');
  const dayUl     = document.getElementById('historyDayList');
  if (!dayView) return;

  if (monthView) monthView.style.display = 'none';
  dayView.style.display = '';
  if (titleEl)   titleEl.textContent = monthName;
  if (summaryEl) summaryEl.innerHTML  = '<span style="color:var(--text-muted)">⏳ Loading…</span>';
  if (dayUl)     dayUl.innerHTML      = '';

  try {
    const res = await apiFetch(
      `/api/consumption/history/days?submeter_id=${submeterId}&year=${year}&month=${month}`
    );
    if (!res.ok) throw new Error('API ' + res.status);
    const data = await res.json();

    const activeDays = data.days.filter(d => d.consumption_m3 > 0).length;
    if (summaryEl) {
      summaryEl.innerHTML = `
        <div style="display:flex;flex-wrap:wrap;gap:18px;font-size:13px;">
          <span>📅 <strong>${data.month_name}</strong></span>
          <span>💧 Total: <strong style="color:var(--cyan)">${data.total_m3.toFixed(3)} m³</strong>
            &nbsp;(${(data.total_m3 * 1000).toFixed(0)} L)</span>
          <span>📊 ${activeDays} active day${activeDays !== 1 ? 's' : ''}</span>
          <span>🔢 Baseline: ${data.baseline} m³</span>
        </div>`;
    }

    const MA = ['','Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    data.days.forEach(d => {
      const li = document.createElement('li');
      li.className   = 'history-item';
      if (!d.consumption_m3 && !d.meter_reading) li.style.opacity = '0.38';

      const mStr = d.meter_reading !== null
        ? `Meter: ${d.meter_reading.toFixed(3)} m³` : 'No meter reading';
      const cStr = d.consumption_m3 > 0
        ? `+${d.consumption_m3.toFixed(3)} m³ (${d.consumption_liters.toFixed(0)} L)` : '—';
      const tStr = d.meter_reading_time
        ? new Date(d.meter_reading_time).toLocaleString('en-PH', {
            timeZone:'Asia/Manila', hour:'2-digit', minute:'2-digit', hour12:true })
        : '';

      li.innerHTML = `
        <div class="history-meta" style="flex:1;">
          <span class="history-label">📸 ${MA[month]} ${d.day}, ${year}${tStr ? '&nbsp;·&nbsp;'+tStr : ''}</span>
          <span class="history-stats">${mStr}<span style="color:var(--cyan);margin-left:8px;">${cStr}</span></span>
        </div>`;
      dayUl.appendChild(li);
    });
  } catch (e) {
    console.error('[History] load days:', e);
    if (summaryEl) summaryEl.innerHTML = '<span style="color:red;">Failed to load days.</span>';
  }
}

function closeHistoryDayView() {
  const mv = document.getElementById('historyMonthView');
  const dv = document.getElementById('historyDayView');
  if (dv) dv.style.display = 'none';
  if (mv) mv.style.display = '';
}


/* ══════════════════════════════════════════════════
   2. DAILY PDF — 24 hourly readings from DB, no "Today Consumed"
      Groups readings by hour, shows hourly delta, totals the day
══════════════════════════════════════════════════ */

async function buildDailyPDFDoc() {
  const { jsPDF } = window.jspdf;
  const doc  = new jsPDF();
  const now  = new Date();
  const submeterName = 'Submeter 1';
  const subId = submetersMap[currentBuilding] || 1;

  // ── Pull today's readings from DB ──
  // Use history/days API so data matches the history page exactly
  const phNow = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Manila' }));
  const year  = phNow.getFullYear();
  const month = phNow.getMonth() + 1;
  const day   = phNow.getDate();

  let dayData = null;
  try {
    const res = await apiFetch(
      `/api/consumption/history/days?submeter_id=${subId}&year=${year}&month=${month}`
    );
    if (res.ok) dayData = await res.json();
  } catch (e) {}

  // Today's entry from monthly days array
  const todayEntry = dayData ? dayData.days.find(d => d.day === day) : null;
  const baseline   = dayData ? dayData.baseline : 0;

  // Pull hourly meter readings for today from /api/readings/
  let hourlyReadings = [];
  try {
    const res = await apiFetch(`/api/readings/?submeter_id=${subId}&limit=5000`);
    if (res.ok) {
      const all = await res.json();
      // Filter: today PHT
      const todayPHT = `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
      hourlyReadings = all.filter(r => {
        // Convert UTC reading_time to PHT date
        const phDate = new Date(r.reading_time)
          .toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }); // YYYY-MM-DD
        return phDate === todayPHT;
      });
      hourlyReadings.sort((a, b) => new Date(a.reading_time) - new Date(b.reading_time));
    }
  } catch (e) {}

  // Compute per-reading deltas and total
  let totalDayConsumed = 0;
  const readingRows = [];
  let prevVal = null;
  hourlyReadings.forEach(r => {
    const val = parseFloat(r.ocr_value);
    const delta = prevVal !== null ? Math.max(0, val - prevVal) : 0;
    totalDayConsumed += delta;
    readingRows.push({ time: r.reading_time, val, delta });
    prevVal = val;
  });

  // If no hourly readings today but todayEntry exists, use its consumption total
  const finalTotal = readingRows.length > 0
    ? totalDayConsumed
    : (todayEntry ? todayEntry.consumption_m3 : 0);

  const firstMeter = readingRows.length > 0 ? readingRows[0].val : (baseline || 0);
  const lastMeter  = readingRows.length > 0 ? readingRows[readingRows.length - 1].val : firstMeter;

  let remark = 'Normal — Consumption is within expected range.';
  let remarkColor = [0, 150, 80];
  if (readingRows.length === 0 && finalTotal === 0) {
    remark = 'No Reading — No hourly readings captured today. Check meter or camera.';
    remarkColor = [100, 100, 100];
  } else if (finalTotal > 5) {
    remark = 'High Usage — Daily consumption above average. Monitor closely.';
    remarkColor = [200, 120, 0];
  }

  const dateLabel = now.toLocaleDateString('en-PH', {
    timeZone:'Asia/Manila', weekday:'long', year:'numeric', month:'long', day:'numeric'
  });

  // ── PDF Header ──
  doc.setFillColor(8, 13, 26); doc.rect(0, 0, 210, 30, 'F');
  doc.setTextColor(0, 212, 255); doc.setFontSize(16); doc.setFont('helvetica','bold');
  doc.text('WATER MONITORING', 20, 13);
  doc.setFontSize(9); doc.setTextColor(180, 200, 220);
  doc.text('Daily Water Consumption Report', 20, 21);
  doc.setTextColor(150, 170, 190);
  doc.text(`${submeterName}  |  ${dateLabel}`, 20, 27);
  doc.setDrawColor(0, 212, 255); doc.setLineWidth(0.5); doc.line(20, 33, 190, 33);

  // ── Meter Readings Summary ──
  let y = 43;
  doc.setFontSize(11); doc.setTextColor(0, 212, 255); doc.setFont('helvetica','bold');
  doc.text('METER READINGS', 20, y); y += 10;
  doc.setFontSize(10);
  [
    ['First Reading', firstMeter.toFixed(3) + ' m³'],
    ['Latest Reading', lastMeter.toFixed(3) + ' m³'],
    ['Total Consumed', finalTotal.toFixed(3) + ' m³  (' + (finalTotal * 1000).toFixed(0) + ' L)'],
    ['Total Hourly Readings', readingRows.length.toString()],
  ].forEach(([l, v]) => {
    doc.setFont('helvetica','bold'); doc.setTextColor(80, 80, 80); doc.text(l + ':', 22, y);
    doc.setFont('helvetica','normal'); doc.setTextColor(20, 20, 20); doc.text(v, 100, y);
    y += 9;
  });
  doc.setDrawColor(220, 220, 220); doc.line(20, y + 2, 190, y + 2); y += 10;

  // ── Hourly Reading Log Table ──
  doc.setFontSize(11); doc.setTextColor(0, 212, 255); doc.setFont('helvetica','bold');
  doc.text('HOURLY READING LOG (24h)', 20, y); y += 8;
  doc.setFillColor(30, 40, 70); doc.rect(20, y, 170, 8, 'F');
  doc.setFontSize(8); doc.setTextColor(200, 220, 255); doc.setFont('helvetica','bold');
  doc.text('Time', 24, y + 5.5);
  doc.text('Meter (m³)', 75, y + 5.5);
  doc.text('Consumed (m³)', 115, y + 5.5);
  doc.text('Liters', 162, y + 5.5);
  y += 10;

  doc.setFont('helvetica','normal'); doc.setFontSize(8);

  if (readingRows.length > 0) {
    readingRows.forEach((r, i) => {
      if (y > 265) { doc.addPage(); y = 20; }
      const timeStr = new Date(r.time).toLocaleTimeString('en-PH', {
        timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', second:'2-digit'
      });
      if (i % 2 === 0) { doc.setFillColor(245, 247, 252); doc.rect(20, y - 4, 170, 8, 'F'); }
      doc.setTextColor(40, 40, 40);
      doc.text(timeStr, 24, y + 1);
      doc.text(r.val.toFixed(3), 75, y + 1);
      doc.text(r.delta > 0 ? '+' + r.delta.toFixed(3) : '—', 115, y + 1);
      doc.text(r.delta > 0 ? (r.delta * 1000).toFixed(0) : '—', 162, y + 1);
      y += 8;
    });
    // Total row
    y += 2;
    doc.setFillColor(8, 13, 26); doc.rect(20, y, 170, 9, 'F');
    doc.setTextColor(0, 212, 255); doc.setFont('helvetica','bold'); doc.setFontSize(8);
    doc.text('TOTAL (24h)', 24, y + 6);
    doc.text(finalTotal.toFixed(3), 115, y + 6);
    doc.text((finalTotal * 1000).toFixed(0), 162, y + 6);
    y += 14;
  } else {
    doc.setTextColor(150, 150, 150);
    doc.text('No hourly readings captured today.', 24, y + 4);
    y += 14;
  }

  // ── Remark ──
  if (y > 255) { doc.addPage(); y = 20; }
  doc.setFontSize(11); doc.setTextColor(0, 212, 255); doc.setFont('helvetica','bold');
  doc.text('STATUS & REMARKS', 20, y); y += 10;
  doc.setFillColor(...remarkColor.map(c => Math.min(255, c * 0.1 + 240)));
  doc.roundedRect(20, y, 170, 18, 3, 3, 'F');
  doc.setDrawColor(...remarkColor); doc.setLineWidth(0.8);
  doc.roundedRect(20, y, 170, 18, 3, 3, 'S');
  doc.setFontSize(9); doc.setTextColor(...remarkColor); doc.setFont('helvetica','bold');
  doc.text('REMARK:', 25, y + 7);
  doc.setFont('helvetica','normal');
  doc.text(doc.splitTextToSize(remark, 130), 55, y + 7);

  // ── Footer ──
  const footerY = doc.internal.pageSize.height - 14;
  doc.setDrawColor(200, 200, 200); doc.line(20, footerY, 190, footerY);
  doc.setFontSize(8); doc.setTextColor(150, 150, 150);
  doc.text(
    `Generated by Water Monitoring System — BSU-Lipa  |  ${now.toLocaleString('en-PH',{timeZone:'Asia/Manila'})}`,
    20, footerY + 7
  );
  return doc;
}


/* ══════════════════════════════════════════════════
   3. MONTHLY PDF — day-by-day from DB, no month-over-month
      Matches History page data exactly
══════════════════════════════════════════════════ */

async function buildMonthlyPDFDoc() {
  const { jsPDF } = window.jspdf;
  const doc  = new jsPDF();
  const now  = new Date();
  const submeterName = 'Submeter 1';
  const subId = submetersMap[currentBuilding] || 1;

  const phNow = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Manila' }));
  const year  = phNow.getFullYear();
  const month = phNow.getMonth() + 1;
  const monthLabel = now.toLocaleDateString('en-PH', {
    timeZone:'Asia/Manila', month:'long', year:'numeric'
  });

  // Pull from same API the history page uses
  let dayData = null;
  try {
    const res = await apiFetch(
      `/api/consumption/history/days?submeter_id=${subId}&year=${year}&month=${month}`
    );
    if (res.ok) dayData = await res.json();
  } catch (e) {}

  const days     = dayData ? dayData.days : [];
  const total    = dayData ? dayData.total_m3 : 0;
  const baseline = dayData ? dayData.baseline : 0;
  const activeDays = days.filter(d => d.consumption_m3 > 0).length;
  const avgDaily = activeDays > 0 ? total / activeDays : 0;

  let remark = 'Normal month — consumption within expected range.';
  let remarkColor = [0, 150, 80];
  if (total === 0) {
    remark = 'No data — No consumption recorded this month yet.';
    remarkColor = [100, 100, 100];
  } else if (avgDaily > 3) {
    remark = 'High monthly usage — Average daily consumption above expected range.';
    remarkColor = [200, 120, 0];
  }

  // ── Header ──
  doc.setFillColor(8, 13, 26); doc.rect(0, 0, 210, 30, 'F');
  doc.setTextColor(245, 197, 24); doc.setFontSize(16); doc.setFont('helvetica','bold');
  doc.text('WATER MONITORING', 20, 13);
  doc.setFontSize(9); doc.setTextColor(180, 200, 220);
  doc.text('Monthly Water Consumption Report', 20, 21);
  doc.setTextColor(150, 170, 190);
  doc.text(`${submeterName}  |  ${monthLabel}`, 20, 27);
  doc.setDrawColor(245, 197, 24); doc.setLineWidth(0.5); doc.line(20, 33, 190, 33);

  // ── Monthly Summary ──
  let y = 43;
  doc.setFontSize(11); doc.setTextColor(245, 197, 24); doc.setFont('helvetica','bold');
  doc.text('MONTHLY SUMMARY', 20, y); y += 10;
  doc.setFontSize(10);
  [
    ['Month',               monthLabel],
    ['Total Consumption',   total.toFixed(3) + ' m³  (' + (total * 1000).toFixed(0) + ' L)'],
    ['Average Daily',       avgDaily.toFixed(3) + ' m³/day'],
    ['Active Days',         activeDays.toString() + ' of ' + days.length + ' days'],
    ['Baseline',            baseline + ' m³'],
  ].forEach(([l, v]) => {
    doc.setFont('helvetica','bold'); doc.setTextColor(80, 80, 80); doc.text(l + ':', 22, y);
    doc.setFont('helvetica','normal'); doc.setTextColor(20, 20, 20); doc.text(v, 100, y);
    y += 9;
  });
  doc.setDrawColor(220, 220, 220); doc.line(20, y + 2, 190, y + 2); y += 10;

  // ── Daily Breakdown Table ──
  doc.setFontSize(11); doc.setTextColor(245, 197, 24); doc.setFont('helvetica','bold');
  doc.text('DAILY BREAKDOWN', 20, y); y += 8;
  doc.setFillColor(30, 40, 70); doc.rect(20, y, 170, 8, 'F');
  doc.setFontSize(8); doc.setTextColor(200, 220, 255); doc.setFont('helvetica','bold');
  doc.text('Day', 24, y + 5.5);
  doc.text('Date', 45, y + 5.5);
  doc.text('Meter Reading (m³)', 85, y + 5.5);
  doc.text('Consumed', 140, y + 5.5);
  doc.text('Liters', 168, y + 5.5);
  y += 10;

  doc.setFont('helvetica','normal'); doc.setFontSize(8);
  const MA = ['','Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  days.forEach((d, i) => {
    if (y > 265) { doc.addPage(); y = 20; }
    const hasData = d.consumption_m3 > 0 || d.meter_reading !== null;
    if (i % 2 === 0) {
      doc.setFillColor(hasData ? 245 : 250, hasData ? 247 : 250, hasData ? 252 : 250);
      doc.rect(20, y - 4, 170, 8, 'F');
    }
    doc.setTextColor(hasData ? 40 : 160, 40, 40);
    doc.text('Day ' + d.day, 24, y + 1);
    doc.text(`${MA[month]} ${d.day}`, 45, y + 1);
    doc.text(d.meter_reading !== null ? d.meter_reading.toFixed(3) : '—', 85, y + 1);
    doc.text(d.consumption_m3 > 0 ? '+' + d.consumption_m3.toFixed(3) : '—', 140, y + 1);
    doc.text(d.consumption_m3 > 0 ? d.consumption_liters.toFixed(0) : '—', 168, y + 1);
    y += 8;
  });

  // Total row
  y += 2;
  doc.setFillColor(8, 13, 26); doc.rect(20, y, 170, 9, 'F');
  doc.setTextColor(245, 197, 24); doc.setFont('helvetica','bold'); doc.setFontSize(8);
  doc.text('MONTHLY TOTAL', 24, y + 6);
  doc.text(total.toFixed(3), 140, y + 6);
  doc.text((total * 1000).toFixed(0), 168, y + 6);
  y += 14;

  // ── Remark ──
  if (y > 255) { doc.addPage(); y = 20; }
  doc.setFontSize(11); doc.setTextColor(245, 197, 24); doc.setFont('helvetica','bold');
  doc.text('REMARKS', 20, y); y += 10;
  doc.setFillColor(...remarkColor.map(c => Math.min(255, c * 0.1 + 235)));
  doc.roundedRect(20, y, 170, 20, 3, 3, 'F');
  doc.setDrawColor(...remarkColor); doc.setLineWidth(0.8);
  doc.roundedRect(20, y, 170, 20, 3, 3, 'S');
  doc.setFontSize(9); doc.setTextColor(...remarkColor); doc.setFont('helvetica','bold');
  doc.text('REMARK:', 25, y + 8);
  doc.setFont('helvetica','normal');
  doc.text(doc.splitTextToSize(remark, 125), 55, y + 8);

  // ── Footer ──
  const footerY = doc.internal.pageSize.height - 14;
  doc.setDrawColor(200, 200, 200); doc.line(20, footerY, 190, footerY);
  doc.setFontSize(8); doc.setTextColor(150, 150, 150);
  doc.text(
    `Generated by Water Monitoring System — BSU-Lipa  |  ${now.toLocaleString('en-PH',{timeZone:'Asia/Manila'})}`,
    20, footerY + 7
  );
  return doc;
}

// Override preview/download to use async buildMonthlyPDFDoc
async function previewMonthlyPDFCurrent() {
  const doc   = await buildMonthlyPDFDoc();
  const modal = document.getElementById('monthlyPdfModal');
  if (modal.parentElement !== document.body) document.body.appendChild(modal);
  document.getElementById('monthlyPdfFrame').src = doc.output('bloburl');
  modal.style.cssText = 'display:flex !important;position:fixed !important;top:0 !important;left:0 !important;width:100% !important;height:100% !important;z-index:99999 !important;align-items:center;justify-content:center;padding:20px;box-sizing:border-box;background:rgba(0,0,0,.85);';
}
async function downloadMonthlyPDFCurrent() {
  const doc = await buildMonthlyPDFDoc();
  doc.save(`Monthly_Report_${'Submeter1'}_${new Date().toISOString().slice(0,7)}.pdf`);
}


/* ══════════════════════════════════════════════════
   4. MANUAL CAPTURE — immediate ESP32 capture
      Does NOT wait for the 1-hour interval
══════════════════════════════════════════════════ */

// manualCapture defined below in v3 additions


/* ══════════════════════════════════════════════════
   5. HOURLY AUTO-CAPTURE (replaces simulation block)
      Interval = 60 min, matching ESP32 config.ini
══════════════════════════════════════════════════ */

const CAPTURE_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

setInterval(async () => {
  const ip = buildingIPs[currentBuilding];
  if (ip) {
    console.log('[HydraTrack] Hourly auto-capture — Submeter', currentBuilding);
    await captureFromESP32();
  }
  // Refresh history if open
  if (document.getElementById('historySection') &&
      document.getElementById('historySection').classList.contains('active')) {
    renderHistoryMonths();
  }
  // Refresh KPI totals
  loadReadingsHistoryFromAPI();
}, CAPTURE_INTERVAL_MS);


/* ══════════════════════════════════════════════════
   ADMIN
══════════════════════════════════════════════════ */
let pendingAction=null;
async function renderAdminUsers() {
  const pList=document.getElementById('pendingList');
  const aList=document.getElementById('approvedList');
  pList.innerHTML='<div style="text-align:center;padding:20px;color:var(--text-muted);">Loading users…</div>';
  try {
    const allRes=await apiFetch('/api/admin/users');
    console.log('Admin users response status:',allRes.status);
    if(!allRes.ok){
      const errData=await allRes.json().catch(()=>({}));
      console.error('Admin users API error:',allRes.status,errData);
      const dbg=document.getElementById('adminDebugLine');
      if(dbg) dbg.textContent=`⚠ API Error ${allRes.status}: ${errData.error||'Unknown'}`;
      if(dbg) dbg.style.color='var(--red)';
      pList.innerHTML=`<div style="text-align:center;padding:20px;color:var(--red);">⚠ API Error ${allRes.status}: ${errData.error||'Unknown'}</div>`;
      return;
    }
    const allUsers=await allRes.json();
    console.log('All users from API:',allUsers);
    const dbg=document.getElementById('adminDebugLine');
    // Clarify "5 vs 7" confusion: the KPI tile shows non-admin users only,
    // but the API returns all users including admins. Spell out the breakdown
    // so the two numbers don't look contradictory.
    const adminCount = allUsers.filter(u => u && u.is_admin).length;
    const nonAdminCount = allUsers.length - adminCount;
    if (dbg) dbg.textContent =
      `API OK — ${allUsers.length} users in DB (${nonAdminCount} regular + ${adminCount} admin)`;
    if(!Array.isArray(allUsers)){
      console.error('Admin API returned non-array',allUsers);
      pList.innerHTML='<div style="text-align:center;padding:20px;color:var(--red);">⚠ Unexpected API response</div>';
      return;
    }
    const pendRes=await apiFetch('/api/admin/users/pending');
    if(!pendRes.ok){
      const errData=await pendRes.json().catch(()=>({}));
      console.error('Pending API error:',pendRes.status,errData);
      return;
    }
    const pending=await pendRes.json();
    console.log('Pending users from API:',pending);
    if(!Array.isArray(pending)){return;}
    const nonAdmin=allUsers.filter(u=>!u.is_admin);
    const approved=nonAdmin.filter(u=>u.is_approved);
    const pendingNonAdmin=pending.filter(u=>!u.is_admin);
    document.getElementById('totalUsers').textContent=nonAdmin.length;
    document.getElementById('pendingCount').textContent=pendingNonAdmin.length;
    document.getElementById('approvedCount').textContent=approved.length;
    document.getElementById('pendingBadge').textContent=pendingNonAdmin.length;
    pList.innerHTML=pendingNonAdmin.length===0?'<div class="empty-state"><div class="empty-state-icon">📭</div><p>No pending verification requests</p></div>':pendingNonAdmin.map(u=>`<div class="user-card" id="ucard-${u.id}"><div class="user-info"><h4>👤 ${u.first_name||''} ${u.last_name||''} <span style="opacity:.5;font-size:12px;">@${u.username}</span></h4><p>📧 ${u.email} · 🕐 ${u.created_at?u.created_at.slice(0,16).replace('T',' '):''}</p></div><div class="user-actions"><button class="btn-approve" onclick="adminApprove(${u.id})">✓ Verify & Approve</button><button class="btn-reject" onclick="adminReject(${u.id})">✗ Reject</button></div></div>`).join('');
    aList.innerHTML=approved.length===0?'<div class="empty-state"><div class="empty-state-icon">👥</div><p>No verified users yet</p></div>':approved.map(u=>`<div class="user-card"><div class="user-info"><h4>👤 ${u.first_name||''} ${u.last_name||''} <span style="opacity:.5;font-size:12px;">@${u.username}</span></h4><p>📧 ${u.email}</p></div><div style="display:flex;align-items:center;gap:12px;"><span class="user-status status-approved">✅ Verified</span><button class="btn-remove" onclick="adminRemove(${u.id})">🗑 Remove</button></div></div>`).join('');
  } catch(e){
    console.error('Failed to load admin users:',e);
    const dbg=document.getElementById('adminDebugLine');
    if(dbg){dbg.textContent='⚠ '+e.message;dbg.style.color='var(--red)';}
    pList.innerHTML=`<div style="text-align:center;padding:20px;color:var(--red);">⚠ Network error: ${e.message}</div>`;
  }
}
/* Helper: read response body as JSON OR plain text, never throws.
   Returns { ok, status, data, raw } so callers don't have to wrap .json()
   in their own try/catch — the previous code was raising "Network error"
   toasts on perfectly successful DELETE responses because the body shape
   varied (204 No Content, plain text, HTML error page from a proxy, etc.). */
async function _safeReadResponse(res) {
  let raw = '';
  let data = null;
  try { raw = await res.text(); } catch (_) {}
  if (raw) {
    try { data = JSON.parse(raw); } catch (_) { data = null; }
  }
  return { ok: res.ok, status: res.status, data: data || {}, raw };
}

async function adminApprove(id) {
  try {
    const res = await apiFetch(`/api/admin/users/${id}/approve`, { method: 'PATCH' });
    const r   = await _safeReadResponse(res);
    if (r.ok) {
      showAdminToast('✅ User approved!');
      renderAdminUsers();
    } else {
      showAdminToast('⚠ ' + (r.data.error || `Server returned ${r.status}`), true);
    }
  } catch (e) {
    console.error('[adminApprove]', e);
    showAdminToast('⚠ Could not reach server', true);
  }
}

function adminReject(id) {
  pendingAction = { type:'reject', id };
  document.getElementById('confirmModalTitle').textContent = 'Reject User?';
  document.getElementById('confirmModalMsg').textContent = 'Reject this user? This cannot be undone.';
  document.getElementById('confirmModal').classList.add('show');
}

function adminRemove(id) {
  pendingAction = { type:'remove', id };
  document.getElementById('confirmModalTitle').textContent = 'Remove User?';
  document.getElementById('confirmModalMsg').textContent = 'Remove this user? They will need to re-register.';
  document.getElementById('confirmModal').classList.add('show');
}

function closeConfirmModal() {
  pendingAction = null;
  document.getElementById('confirmModal').classList.remove('show');
}

async function doConfirmAction() {
  if (!pendingAction) return;
  const { type, id } = pendingAction;
  pendingAction = null;
  document.getElementById('confirmModal').classList.remove('show');
  try {
    const endpoint = type === 'reject' ? `/api/admin/users/${id}/reject` : `/api/admin/users/${id}`;
    const method   = type === 'remove' ? 'DELETE' : 'PATCH';
    const res = await apiFetch(endpoint, { method });
    const r   = await _safeReadResponse(res);
    if (r.ok) {
      // Success: a 200/204 — show a clean "success" toast (was using
      // `isError=true` previously, which made the toast red on success).
      showAdminToast(type === 'reject' ? '❌ User rejected' : '🗑 User removed', false);
      renderAdminUsers();
    } else {
      showAdminToast('⚠ ' + (r.data.error || `Server returned ${r.status}`), true);
    }
  } catch (e) {
    console.error('[doConfirmAction]', e);
    showAdminToast('⚠ Could not reach server', true);
  }
}
document.getElementById('confirmModal').addEventListener('click',e=>{if(e.target===document.getElementById('confirmModal'))closeConfirmModal();});
function showAdminToast(msg,isError=false){const t=document.getElementById('adminToast');t.textContent=msg;t.className='toast'+(isError?' error':'');t.classList.add('show');setTimeout(()=>t.classList.remove('show'),3000);}

/* ══════════════════════════════════════════════════
   AUTO CAPTURE & COUNTDOWN
══════════════════════════════════════════════════ */
let autoCaptureTimer=null,countdownTimer=null,captureCountdownVal=10;

function startAutoCapture() {
  if(autoCaptureTimer){clearInterval(autoCaptureTimer);autoCaptureTimer=null;}
  if(countdownTimer){clearInterval(countdownTimer);countdownTimer=null;}
  document.getElementById('captureCountdown').style.display='flex';
  document.getElementById('capturePlaceholder').style.display='block';
  document.getElementById('capturePlaceholder').innerHTML='📸 Auto-capture every 1 hour';
  startCountdownRing();
}

function stopAutoCapture() {
  if(autoCaptureTimer){clearInterval(autoCaptureTimer);autoCaptureTimer=null;}
  if(countdownTimer){clearInterval(countdownTimer);countdownTimer=null;}
  const captureImg=document.getElementById('captureImg');
  captureImg.src='';captureImg.style.display='none';
  document.getElementById('captureCountdown').style.display='none';
  document.getElementById('capturePlaceholder').style.display='block';
  document.getElementById('capturePlaceholder').innerHTML='⏳ Waiting…';
  document.getElementById('captureTimestamp').textContent='';
  document.getElementById('captureOcrBadge').style.display='none';
}

function saveCaptureToCache(bldg) {
  const capImg=document.getElementById('captureImg');const capTs=document.getElementById('captureTimestamp');const ocrBadge=document.getElementById('captureOcrBadge');
  captureCache[bldg]={src:capImg?capImg.src:'',timestamp:capTs?capTs.textContent:'',ocrText:ocrBadge?ocrBadge.textContent:'',ocrDisplay:ocrBadge?ocrBadge.style.display:'none'};
}

/* ══════════════════════════════════════════════════
   AI-ON-THE-EDGE INTEGRATION
══════════════════════════════════════════════════ */
async function fetchAIEdgeJSON(ip) {
  try {
    const resp=await fetch(`/api/proxy/edge/json?ip=${ip}`,{signal:AbortSignal.timeout(5000)});
    if(!resp.ok) return null;
    const data=await resp.json();
    const keys=Object.keys(data);
    for(const k of keys){if(data[k]&&typeof data[k].value!=='undefined')return{...data[k],flowName:k};}
    return null;
  } catch{return null;}
}

async function fetchAIEdgeImage(ip,useAnnotated=true) {
  const endpoint=useAnnotated?'alg_roi':'raw';
  try {
    const resp=await fetch(`/api/proxy/edge/${endpoint}?ip=${ip}&t=${Date.now()}`,{signal:AbortSignal.timeout(8000)});
    if(!resp.ok) throw new Error('HTTP '+resp.status);
    return await resp.blob();
  } catch{if(useAnnotated)return fetchAIEdgeImage(ip,false);return null;}
}

async function triggerAIEdgeFlow(ip) {
  try{await fetch(`/api/proxy/edge/flow_start?ip=${ip}`,{signal:AbortSignal.timeout(3000)});}catch{}
}

async function captureFromESP32() {
  const bldg=currentBuilding;
  const captureImg=document.getElementById('captureImg');
  const tsEl=document.getElementById('captureTimestamp');
  const ocrBadge=document.getElementById('captureOcrBadge');
  const placeholder=document.getElementById('capturePlaceholder');
  const ip=buildingIPs[bldg];
  const mode=cameraMode[bldg]||'ai_edge';
  if(!ip){
    if(placeholder){placeholder.style.display='block';placeholder.innerHTML='⏳ No IP configured…';}
    return;
  }
  const now=new Date();const tsText='📸 '+now.toLocaleTimeString('en-PH',{timeZone:'Asia/Manila'});
  ocrBadge.style.display='inline-flex';tsEl.textContent=tsText;

  try {
    if(mode==='plain') {
      ocrBadge.textContent='📷 Snapshot…';
      const resp=await fetch(`/api/proxy/capture?ip=${ip}&port=80&t=${Date.now()}`,{signal:AbortSignal.timeout(8000)});
      if(resp.ok){
        const blob=await resp.blob();const imgUrl=URL.createObjectURL(blob);
        captureImg.src=imgUrl;captureImg.style.display='block';
        if(placeholder) placeholder.style.display='none';
        setTimeout(()=>URL.revokeObjectURL(imgUrl),60000);
        ocrBadge.textContent='📷 Snapshot (switch to AI-on-the-Edge mode for meter readings)';
        captureCache[bldg].src=captureImg.src;captureCache[bldg].timestamp=tsText;captureCache[bldg].ocrText=ocrBadge.textContent;captureCache[bldg].ocrDisplay='inline-flex';
      } else { ocrBadge.textContent='⚠ Snapshot failed'; }
      saveCaptureToCache(bldg);return;
    }

    // AI-on-the-edge mode
    ocrBadge.textContent='🤖 AI reading…';
    const[imgBlob,jsonResult]=await Promise.all([fetchAIEdgeImage(ip,true),fetchAIEdgeJSON(ip)]);

    if(imgBlob){
      const imgUrl=URL.createObjectURL(imgBlob);
      captureImg.src=imgUrl;captureImg.style.display='block';
      if(placeholder) placeholder.style.display='none';
      captureImg.style.transition='opacity .15s';captureImg.style.opacity='0.3';
      setTimeout(()=>{captureImg.style.opacity='1';},120);
      setTimeout(()=>URL.revokeObjectURL(imgUrl),60000);
    }

    if(jsonResult){
      const reading=parseFloat(jsonResult.value);
      const hasValidReading=!isNaN(reading)&&reading>0;
      const hasError=jsonResult.error&&jsonResult.error!=='no error';
      
      if(hasValidReading){
        // Show the reading even if ESP flagged "Rate too high" — value is still valid
        const rateStr=jsonResult.rate?` • ${parseFloat(jsonResult.rate).toFixed(4)} m³/h`:'';
        const errorNote=hasError?` (${jsonResult.error})`:'';
        const ocrText=`🤖 ${reading.toFixed(3)} m³${rateStr}${errorNote}`;
        if(currentBuilding===bldg) ocrBadge.textContent=ocrText;
        captureCache[bldg].ocrText=ocrText;captureCache[bldg].ocrDisplay='inline-flex';
        if(ocrPreviousValue[bldg]===undefined){ocrPreviousValue[bldg]=reading;}
        else if(reading>ocrPreviousValue[bldg]){ocrPreviousValue[bldg]=reading;}
      } else if(hasError){
        const ocrText=`⚠ ${jsonResult.error}`;
        if(currentBuilding===bldg) ocrBadge.textContent=ocrText;
        captureCache[bldg].ocrText=ocrText;captureCache[bldg].ocrDisplay='inline-flex';
      } else {
        const ocrText='⚠ No AI result — device busy?';
        if(currentBuilding===bldg) ocrBadge.textContent=ocrText;
        captureCache[bldg].ocrText=ocrText;
      }
    } else {
      const ocrText='⚠ No AI result — device busy?';
      if(currentBuilding===bldg) ocrBadge.textContent=ocrText;
      captureCache[bldg].ocrText=ocrText;
    }

    saveCaptureToCache(bldg);
    triggerAIEdgeFlow(ip);

  } catch(err){
    console.error('[AI-EDGE] Capture failed:',err);
    tsEl.textContent='⚠ Capture failed — retrying…';ocrBadge.style.display='none';
    if(placeholder&&captureImg.style.display==='none'){placeholder.style.display='block';placeholder.innerHTML='⚠ Cannot reach AI-on-the-edge — retrying…';}
  }
}

async function refreshAIEdgeStatus() {
  const bldg=currentBuilding;const ip=buildingIPs[bldg];if(!ip) return;
  document.getElementById('aiEdgeFlowStatus').textContent='⏳ loading…';
  document.getElementById('aiEdgeLastValue').textContent='⏳';
  document.getElementById('aiEdgeError').textContent='—';
  try {
    const[jsonResult,flowResp]=await Promise.all([
      fetchAIEdgeJSON(ip),
      fetch(`/api/proxy/edge/statusflow?ip=${ip}`,{signal:AbortSignal.timeout(4000)}).then(r=>r.json()).then(j=>j.raw||j.status||JSON.stringify(j)).catch(()=>null)
    ]);
    if(jsonResult){
      const hasValue=jsonResult.value&&!isNaN(parseFloat(jsonResult.value))&&parseFloat(jsonResult.value)>0;
      const reading=hasValue?parseFloat(jsonResult.value).toFixed(3):'—';
      document.getElementById('aiEdgeLastValue').textContent=hasValue?`${reading} m³`:'—';
      document.getElementById('aiEdgeRate').textContent=jsonResult.rate?`${parseFloat(jsonResult.rate).toFixed(4)} m³/h`:'0.0000 m³/h';
      document.getElementById('aiEdgeError').textContent=jsonResult.error||'—';
      document.getElementById('aiEdgeTimestamp').textContent=jsonResult.timestamp?jsonResult.timestamp.replace('T',' ').substring(0,19):'—';
      const meterDisp=document.getElementById('meterReadingDisplay');if(meterDisp)meterDisp.textContent=hasValue?reading:'—';
      const statusDisp=document.getElementById('deviceStatusDisplay');
      if(statusDisp){
        if(hasValue){statusDisp.innerHTML='<span class="status-dot" style="color:var(--green);background:var(--green);"></span>Online';statusDisp.style.color='var(--green)';}
        else{statusDisp.innerHTML='<span class="status-dot" style="color:var(--gold);background:var(--gold);"></span>'+(jsonResult.error||'Unknown');statusDisp.style.color='var(--gold)';}
      }
    } else {
      document.getElementById('aiEdgeLastValue').textContent='⚠ offline';
      document.getElementById('aiEdgeError').textContent='Cannot reach device';
      // Do NOT wipe the meter reading display when the device goes offline —
      // keep the last known reading visible so the user can still see the
      // most recent OCR'd value. The status dot below shows the offline state;
      // we don't need to blank the number too.
      const statusDisp=document.getElementById('deviceStatusDisplay');
      if(statusDisp){statusDisp.innerHTML='<span class="status-dot" style="color:var(--red);background:var(--red);"></span>Offline';statusDisp.style.color='var(--red)';}
    }
    if(flowResp) document.getElementById('aiEdgeFlowStatus').textContent=flowResp.trim()||'—';
    else document.getElementById('aiEdgeFlowStatus').textContent='—';
  } catch(e){document.getElementById('aiEdgeFlowStatus').textContent='⚠ Error';document.getElementById('aiEdgeLastValue').textContent='—';}
}

async function manualTriggerFlow() {
  const ip=buildingIPs[currentBuilding];if(!ip) return;
  const btn=event.target;btn.textContent='⏳ Triggering…';btn.disabled=true;
  await triggerAIEdgeFlow(ip);
  setTimeout(()=>{btn.textContent='▶ Trigger Flow';btn.disabled=false;},1500);
  setTimeout(refreshAIEdgeStatus,3000);
}
async function lightOnEdge()  { const ip=buildingIPs[currentBuilding];if(ip)await fetch(`/api/proxy/edge/lighton?ip=${ip}`).catch(()=>{}); }
async function lightOffEdge() { const ip=buildingIPs[currentBuilding];if(ip)await fetch(`/api/proxy/edge/lightoff?ip=${ip}`).catch(()=>{}); }

async function setPreValueOnDevice() {
  const ip=buildingIPs[currentBuilding];
  if(!ip){alert('No ESP32 IP configured.');return;}
  try {
    const result=await fetchAIEdgeJSON(ip);
    let currentVal=0;
    if(result&&result.value) currentVal=parseFloat(result.value);
    const val=prompt('Set PreValue to match current meter reading.\n\nCurrent AI reading: '+(currentVal||'unknown')+' m³\n\nEnter the correct meter value:',currentVal?currentVal.toFixed(3):'0');
    if(val===null||val==='') return;
    const numVal=parseFloat(val);
    if(isNaN(numVal)){alert('Please enter a valid number.');return;}
    // Use proxy to set PreValue on ESP32
    await fetch(`/api/proxy/edge/setprevalue?ip=${ip}&value=${numVal.toFixed(4)}`,{signal:AbortSignal.timeout(5000)}).catch(()=>{});
    alert('PreValue set to '+numVal.toFixed(3)+' m³.\n\nClick "Trigger Flow" to verify.');
    _lastPolledValue[currentBuilding]=numVal;
    ocrPreviousValue[currentBuilding]=numVal;
    buildings[currentBuilding].previous=numVal;
    setTimeout(refreshAIEdgeStatus,2000);
  } catch(e){alert('Error: '+e.message);}
}

setInterval(()=>{
  const dashActive=document.getElementById('dashboardPage')?.classList.contains('active');
  if(dashActive) refreshAIEdgeStatus();
},30000);

/* ── REAL-TIME CHART POLLING ─────────────────────── */
/* Polls AI-on-the-Edge every 30s and processes any new readings into charts */
let _lastPolledValue={A:null,B:null};
async function pollEdgeForCharts() {
  for(const bldg of ['A','B']) {
    const ip=buildingIPs[bldg];
    if(!ip) continue;
    try {
      const result=await fetchAIEdgeJSON(ip);
      if(!result) continue;
      
      // Accept reading even if error is "Rate too high" — the value is still valid
      // Only skip if there's truly no value
      const reading=parseFloat(result.value);
      if(isNaN(reading)||reading<=0) continue;

      // Log rate errors but still use the reading
      if(result.error&&result.error!=='no error') {
        console.log('[HydraTrack] ESP returned:',result.error,'but value',reading,'is valid — using it');
      }

      // Initialize previous value if first poll
      if(_lastPolledValue[bldg]===null) {
        _lastPolledValue[bldg]=reading;
        ocrPreviousValue[bldg]=reading;
        buildings[bldg].previous=reading;
        if(bldg===currentBuilding) {
          const rateStr=result.rate?parseFloat(result.rate).toFixed(4)+' m³/h':'0.0000 m³/h';
          document.getElementById('percentageChange').innerText='Meter: '+reading.toFixed(3)+' m³  |  Rate: '+rateStr;
        }
        continue;
      }

      // Process if reading changed (water is flowing)
      if(reading>_lastPolledValue[bldg]) {
        const delta=reading-_lastPolledValue[bldg];
        // Reject spikes > 50 m³ per poll cycle (obviously misread)
        if(delta>50) { console.warn('[HydraTrack] Spike rejected:',delta,'m³ for',bldg); continue; }
        const savedBuilding=currentBuilding;
        currentBuilding=bldg;
        processReading(_lastPolledValue[bldg],reading);
        syncChartsSection();
        currentBuilding=savedBuilding;
        _lastPolledValue[bldg]=reading;
      }

      // Always update meter display for active submeter
      if(bldg===currentBuilding) {
        const rateStr=result.rate?parseFloat(result.rate).toFixed(4)+' m³/h':'0.0000 m³/h';
        document.getElementById('percentageChange').innerText='Meter: '+reading.toFixed(3)+' m³  |  Rate: '+rateStr;
      }
    } catch(e){}
  }
}
setInterval(pollEdgeForCharts,15000);
setInterval(loadDashRecommendations,60000); // Refresh AI recommendations every 60s
setTimeout(pollEdgeForCharts,5000);

const HOURLY_CAPTURE_SECS = 3600; // 1 hour
// Returns { time: Date, secs: integer } where `time` is the next top-of-hour
// capture in PH time. The ESP32 wakes once per hour, 24 hours a day — so
// "next capture" is simply the next top-of-hour, regardless of clock.
//
// We compute the PH "now" via Intl.DateTimeFormat parts, NOT
// `new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Manila' }))`
// — that older pattern silently breaks on non-PH devices because the result
// of toLocaleString gets re-parsed using the BROWSER's local timezone.
function _getNextCaptureTime() {
  const now = new Date();
  const phParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  }).formatToParts(now).reduce((acc, p) => { acc[p.type] = p.value; return acc; }, {});
  const phY = +phParts.year, phMo = +phParts.month, phD = +phParts.day;
  const phH = (+phParts.hour) % 24;
  const phMi = +phParts.minute, phS = +phParts.second;

  const secsUntilNextHour = 3600 - (phMi * 60 + phS);
  const nextH = (phH + 1) % 24;

  const _phDateFor = (y, mo, d, h) => {
    // PH = UTC+8, no DST. PH wall-clock (y, mo, d, h:00) → UTC instant.
    const utcGuess = Date.UTC(y, mo - 1, d, h, 0, 0);
    return new Date(utcGuess - 8 * 3600 * 1000);
  };

  // If next hour rolls past midnight (current hour is 23), the target
  // belongs to TOMORROW'S 00:00 PH.
  let targetY = phY, targetMo = phMo, targetD = phD;
  if (nextH === 0) {
    // Add one PH day. Easiest: build today's UTC midnight, add 24h, read parts back.
    const tomorrowUtc = Date.UTC(phY, phMo - 1, phD) + 24 * 3600 * 1000;
    const tomorrowParts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Manila',
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date(tomorrowUtc)).reduce(
      (acc, p) => { acc[p.type] = p.value; return acc; }, {});
    targetY  = +tomorrowParts.year;
    targetMo = +tomorrowParts.month;
    targetD  = +tomorrowParts.day;
  }

  const t = _phDateFor(targetY, targetMo, targetD, nextH);
  return { time: t, secs: secsUntilNextHour };
}

function startCountdownRing() {
  if(countdownTimer) clearInterval(countdownTimer);
  captureCountdownVal = HOURLY_CAPTURE_SECS;
  const numEl = document.getElementById('countdownNum');
  const cdEl  = document.getElementById('captureCountdown');
  if(cdEl) cdEl.style.display = 'flex';
  _updateCountdownDisplay(numEl);
  countdownTimer = setInterval(() => {
    captureCountdownVal--;
    _updateCountdownDisplay(numEl);
    if(captureCountdownVal <= 0) {
      captureCountdownVal = HOURLY_CAPTURE_SECS;
      captureFromESP32();
    }
  }, 1000);
}

function _updateCountdownDisplay(numEl) {
  const { time, secs } = _getNextCaptureTime();
  // Show as HH:MM (12-hr PH format)
  const label = time.toLocaleTimeString('en-PH', {
    timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit', hour12: true
  });
  if(numEl) numEl.textContent = label;
  // Sync internal countdown with actual seconds remaining
  captureCountdownVal = secs;
}

/* ══════════════════════════════════════════════════
   INIT
══════════════════════════════════════════════════ */
(async function init() {
  if(sessionStorage.getItem('loggedIn')==='true'&&getToken()){
    try {
      const res=await apiFetch('/api/auth/me');
      if(res.ok){
        const user=await res.json();setUser(user);
        sessionStorage.setItem('username',user.username);
        showPage('dashboardPage');
        if(user.is_admin) {document.getElementById('adminBtn').style.display='inline-block';}
        else {document.getElementById('adminBtn').style.display='none';const ac=document.getElementById('adminEdgeControls');if(ac)ac.style.display='none';}
        
        await loadDeviceIPsFromAPI();
        autoConnectAllCameras();
        startAutoCapture();
        loadReadingsHistoryFromAPI();
        setTimeout(preInitChartsIfNeeded,400);
        loadDashRecommendations();
        return;
      }
    } catch(e){}
    clearToken();
  }
  showPage('loginPage');
})();

/* ── v3 additions ── */
/* ═══════════════════════════════════════════════════════════════════
   HYDRATRACK v3 ADDITIONS
   Add these functions to hydratrack.js (append at bottom, or replace
   matching functions)

   1. openReportsModal / closeReportsModal — merged report picker
   2. rptGoYear / rptGoMonth — breadcrumb navigation
   3. rptLoadYearView — Jan–Dec grid
   4. rptLoadMonthView — day-by-day breakdown
   5. rptPreviewPDF — inline PDF preview
   6. rptDownloadPDF — download current report PDF
   7. manualCapture (fixed) — works with new capture button HTML
   8. previewDailyPDF / closeDailyPdfModal (stubs kept for compat)
   9. openDeviceSettings / closeDeviceSettings (fixed)
   ═══════════════════════════════════════════════════════════════════ */

/* ══════════════════════════════════════════════════
   MERGED REPORTS MODAL
   Jan–Dec year overview → click month → day list
   → Preview PDF inline → Download
══════════════════════════════════════════════════ */

const MONTH_NAMES = ['January','February','March','April','May','June',
                     'July','August','September','October','November','December'];
const MONTH_SHORT = ['Jan','Feb','Mar','Apr','May','Jun',
                     'Jul','Aug','Sep','Oct','Nov','Dec'];

// Current state of the reports modal
let _rpt = {
  view:       'year',   // 'year' | 'month' | 'pdf'
  year:       new Date().getFullYear(),
  month:      null,     // 1-based
  monthName:  '',
  dayData:    null,     // full API response for selected month
  pdfDoc:     null,     // current jsPDF doc
  pdfType:    null,     // 'daily' | 'monthly'
};

function openReportsModal() {
  // Sync submeter select with current building
  const sel = document.getElementById('rptSubmeterSel');
  if (sel) sel.value = currentBuilding || 'A';

  document.getElementById('reportsModal').style.display = 'flex';
  _rpt.view = 'year';
  _rpt.month = null;
  _rpt.pdfDoc = null;
  rptShowView('year');
  rptLoadYearView();
}

function closeReportsModal() {
  document.getElementById('reportsModal').style.display = 'none';
  // Clear iframe to free memory
  const frame = document.getElementById('rptPdfFrame');
  if (frame) frame.src = '';
}

function rptReload() {
  // When submeter changes, sync the building and reload current view
  const sel = document.getElementById('rptSubmeterSel');
  if (sel) switchBuilding(sel.value);
  if (_rpt.view === 'year') rptLoadYearView();
  else if (_rpt.view === 'month' && _rpt.month) rptLoadMonthView(_rpt.year, _rpt.month, _rpt.monthName);
}

function rptShowView(view) {
  ['rptYearView','rptMonthView','rptPdfView','rptLoading'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
  const pdfBar = document.getElementById('rptPdfBar');
  if (pdfBar) pdfBar.style.display = 'none';

  const dlBtn = document.getElementById('rptDownloadBtn');

  if (view === 'loading') {
    document.getElementById('rptLoading').style.display = 'block';
    if (dlBtn) dlBtn.style.display = 'none';
  } else if (view === 'year') {
    document.getElementById('rptYearView').style.display = 'block';
    if (dlBtn) dlBtn.style.display = 'none';
    // Breadcrumb
    document.getElementById('rpt-crumb-month').style.display = 'none';
    document.getElementById('rpt-crumb-day').style.display = 'none';
  } else if (view === 'month') {
    document.getElementById('rptMonthView').style.display = 'block';
    if (dlBtn) dlBtn.style.display = 'inline-block';
    document.getElementById('rpt-crumb-month').style.display = 'inline';
    document.getElementById('rpt-crumb-day').style.display = 'none';
  } else if (view === 'pdf') {
    document.getElementById('rptPdfView').style.display = 'block';
    if (pdfBar) pdfBar.style.display = 'flex';
    if (dlBtn) dlBtn.style.display = 'inline-block';
  }
  _rpt.view = view;
}

function rptGoYear() {
  _rpt.month = null;
  _rpt.pdfDoc = null;
  rptShowView('year');
  rptLoadYearView();
}

function rptGoMonth() {
  if (_rpt.month) {
    rptShowView('month');
    if (_rpt.dayData) rptRenderMonthView(_rpt.dayData);
  }
}

/* ── Year view: Jan–Dec grid ── */
async function rptLoadYearView() {
  rptShowView('loading');
  const subId = submetersMap[currentBuilding] || 1;
  let monthsWithData = [];

  try {
    const res = await apiFetch('/api/consumption/history/months?submeter_id=' + subId);
    if (res.ok) {
      const data = await res.json();
      const subData = data.find(s => s.submeter_id === subId) || data[0];
      if (subData && subData.months) monthsWithData = subData.months;
    }
  } catch (e) { console.error('[Reports] year load:', e); }

  // Build a lookup: month number → data
  const dataByMonth = {};
  monthsWithData.forEach(m => { dataByMonth[m.month] = m; });

  const grid = document.getElementById('rptYearGrid');
  grid.innerHTML = '';

  const currentMonth = new Date().getMonth() + 1;
  const currentYear  = new Date().getFullYear();

  for (let m = 1; m <= 12; m++) {
    const mData   = dataByMonth[m];
    const hasData = !!mData;
    const isCurrent = (m === currentMonth && _rpt.year === currentYear);

    const card = document.createElement('div');
    card.style.cssText = [
      'padding:14px 16px',
      'border-radius:10px',
      'border:1px solid ' + (hasData ? 'rgba(56,189,248,0.25)' : 'rgba(255,255,255,0.06)'),
      'background:' + (isCurrent ? 'rgba(56,189,248,0.08)' : hasData ? 'rgba(56,189,248,0.04)' : 'rgba(255,255,255,0.02)'),
      'cursor:' + (hasData ? 'pointer' : 'default'),
      'transition:all .15s',
      'position:relative',
    ].join(';');

    if (hasData) {
      card.onmouseenter = () => { card.style.background = 'rgba(56,189,248,0.14)'; card.style.transform = 'translateY(-2px)'; };
      card.onmouseleave = () => { card.style.background = isCurrent ? 'rgba(56,189,248,0.08)' : 'rgba(56,189,248,0.04)'; card.style.transform = ''; };
      card.onclick = () => rptLoadMonthView(_rpt.year, m, MONTH_NAMES[m - 1] + ' ' + _rpt.year);
    }

    card.innerHTML = `
      <div style="font-size:11px;font-weight:700;font-family:var(--font-mono,monospace);color:${hasData ? 'var(--cyan,#38bdf8)' : 'var(--text-muted,#64748b)'};letter-spacing:.04em;margin-bottom:6px;">
        ${MONTH_SHORT[m - 1].toUpperCase()} ${_rpt.year}
        ${isCurrent ? '<span style="font-size:9px;background:rgba(56,189,248,0.2);color:var(--cyan,#38bdf8);padding:1px 5px;border-radius:3px;margin-left:4px;">NOW</span>' : ''}
      </div>
      ${hasData ? `
        <div style="font-size:13px;font-weight:800;color:var(--text,#e2e8f0);font-family:var(--font-mono,monospace);">${mData.total_m3.toFixed(3)} m³</div>
        <div style="font-size:10px;color:var(--text-muted,#64748b);margin-top:2px;">${mData.days_with_data} days · ${(mData.total_m3*1000).toFixed(0)} L</div>
        <div style="font-size:9px;color:var(--cyan,#38bdf8);margin-top:6px;opacity:.7;">Click to view ›</div>
      ` : `
        <div style="font-size:11px;color:var(--text-muted,#64748b);opacity:.5;">No data</div>
      `}
    `;
    grid.appendChild(card);
  }

  rptShowView('year');
}

/* ── Month view: day-by-day list ── */
async function rptLoadMonthView(year, month, monthName) {
  _rpt.month = month;
  _rpt.monthName = monthName;
  rptShowView('loading');

  // Update breadcrumb
  const lbl = document.getElementById('rpt-crumb-month-label');
  if (lbl) lbl.textContent = monthName;

  const subId = submetersMap[currentBuilding] || 1;
  let dayData = null;
  try {
    const res = await apiFetch(`/api/consumption/history/days?submeter_id=${subId}&year=${year}&month=${month}`);
    if (res.ok) dayData = await res.json();
  } catch (e) { console.error('[Reports] month load:', e); }

  if (!dayData) {
    document.getElementById('rptMonthSummary').innerHTML = '<span style="color:red;">Failed to load data.</span>';
    rptShowView('month');
    return;
  }

  _rpt.dayData = dayData;
  rptRenderMonthView(dayData);
}

function rptRenderMonthView(data) {
  const activeDays = data.days.filter(d => d.consumption_m3 > 0).length;
  document.getElementById('rptMonthSummary').innerHTML = `
    <div style="display:flex;flex-wrap:wrap;gap:20px;font-size:12px;">
      <span>📅 <strong style="color:var(--text,#e2e8f0);">${data.month_name}</strong></span>
      <span>💧 Total: <strong style="color:var(--cyan,#38bdf8);">${data.total_m3.toFixed(3)} m³</strong> (${(data.total_m3*1000).toFixed(0)} L)</span>
      <span>📊 ${activeDays} active day${activeDays!==1?'s':''} of ${data.days.length}</span>
      <span>📐 Avg/day: ${activeDays>0?(data.total_m3/activeDays).toFixed(3):0} m³</span>
      <span style="color:var(--text-muted,#64748b);font-size:10px;">Click a day to see 24-hour readings</span>
    </div>`;

  const list = document.getElementById('rptDayList');
  list.innerHTML = '';
  const MA = ['','Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const mn = data.month;

  data.days.forEach(d => {
    const hasData = d.consumption_m3 > 0 || d.meter_reading !== null;

    // ── Time display: ISO string from server already has +08:00 ──
    let timeStr = '';
    if (d.meter_reading_time) {
      try {
        // Server sends '2026-04-01T23:05:00+08:00' — parse directly
        const dt = new Date(d.meter_reading_time);
        timeStr = dt.toLocaleTimeString('en-PH', {
          timeZone: 'Asia/Manila',
          hour: '2-digit', minute: '2-digit', hour12: true
        });
      } catch(e) {}
    }

    const meterStr    = d.meter_reading !== null ? `${d.meter_reading.toFixed(3)} m³` : '—';
    const consumedStr = d.consumption_m3 > 0 ? `+${d.consumption_m3.toFixed(3)} m³` : '—';
    const litersStr   = d.consumption_m3 > 0 ? `${d.consumption_liters.toFixed(0)} L` : '';

    const row = document.createElement('div');
    row.style.cssText = [
      'display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px',
      'padding:10px 14px',
      'border-radius:8px',
      'border:1px solid ' + (hasData ? 'rgba(56,189,248,0.18)' : 'rgba(255,255,255,0.04)'),
      'background:' + (hasData ? 'rgba(56,189,248,0.03)' : 'rgba(255,255,255,0.01)'),
      'opacity:' + (hasData ? '1' : '.35'),
      'cursor:' + (hasData ? 'pointer' : 'default'),
      'transition:all .12s',
    ].join(';');

    if (hasData) {
      row.onmouseenter = () => { row.style.background='rgba(56,189,248,0.10)'; row.style.borderColor='rgba(56,189,248,0.35)'; };
      row.onmouseleave = () => { row.style.background='rgba(56,189,248,0.03)'; row.style.borderColor='rgba(56,189,248,0.18)'; };
      row.onclick = () => rptLoadHourlyView(data.submeter_id, d.date, `${MA[mn]} ${d.day}, ${data.year}`);
    }

    row.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;">
        <span style="font-family:var(--font-mono,monospace);font-size:10px;font-weight:700;color:var(--text-muted,#64748b);min-width:44px;">Day ${String(d.day).padStart(2,'0')}</span>
        <div>
          <div style="font-family:var(--font-mono,monospace);font-size:11px;color:var(--text,#e2e8f0);">
            ${MA[mn]} ${d.day}${timeStr ? '&nbsp;·&nbsp;<span style="color:var(--text-muted,#64748b);">last at '+timeStr+'</span>' : ''}
          </div>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:14px;font-family:var(--font-mono,monospace);font-size:11px;">
        <span style="color:var(--text-muted,#64748b);font-size:10px;">${meterStr}</span>
        <span style="color:var(--cyan,#38bdf8);font-weight:700;">${consumedStr}</span>
        ${litersStr?`<span style="color:var(--text-muted,#64748b);font-size:10px;">${litersStr}</span>`:''}
        ${hasData ? '<span style="color:var(--text-muted,#64748b);font-size:10px;opacity:.6;">›</span>' : ''}
      </div>`;
    list.appendChild(row);
  });

  rptShowView('month');
}

/* ── Hourly drill-down: click a day → 24-row hourly table ── */
async function rptLoadHourlyView(submeterId, dateStr, dateLabel) {
  // Push a "day" level onto the breadcrumb
  const crumbDay   = document.getElementById('rpt-crumb-day');
  const crumbDayLbl = document.getElementById('rpt-crumb-day-label');
  if (crumbDay) crumbDay.style.display = 'inline';
  if (crumbDayLbl) crumbDayLbl.textContent = dateLabel;

  // Swap body content to hourly view
  const list = document.getElementById('rptDayList');
  const summary = document.getElementById('rptMonthSummary');
  summary.innerHTML = `<span style="color:var(--text-muted,#64748b);font-size:12px;">⏳ Loading hourly readings for ${dateLabel}…</span>`;
  list.innerHTML = '';

  try {
    const res = await apiFetch(
      `/api/consumption/history/hours?submeter_id=${submeterId}&date=${dateStr}`
    );
    if (!res.ok) throw new Error('API ' + res.status);
    const data = await res.json();

    const dlBtn = document.getElementById('rptDownloadBtn');
    // Store for PDF
    _rpt.hourlyData = data;
    _rpt.pdfType    = 'daily';
    if (dlBtn) {
      dlBtn.style.display = 'inline-block';
      dlBtn.textContent   = '⬇ Download Daily PDF';
      dlBtn.onclick       = () => rptDownloadDailyPDF(data);
    }

    // Summary bar
    summary.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;gap:18px;font-size:12px;align-items:center;">
        <button onclick="rptGoMonth()" style="padding:4px 10px;background:rgba(100,116,139,0.15);color:var(--text-muted,#64748b);border:1px solid rgba(100,116,139,0.25);border-radius:5px;font-size:11px;cursor:pointer;">← Back to ${_rpt.monthName||'Month'}</button>
        <span>📅 <strong style="color:var(--text,#e2e8f0);">${data.date_label}</strong></span>
        <span>💧 Total: <strong style="color:var(--cyan,#38bdf8);">${data.total_day_m3.toFixed(3)} m³</strong> (${data.total_day_liters.toFixed(0)} L)</span>
        <span>📸 ${data.reading_count} readings</span>
      </div>`;

    list.innerHTML = '';

    if (!data.readings.length) {
      list.innerHTML = '<div style="color:var(--text-muted,#64748b);padding:20px;text-align:center;font-family:var(--font-mono,monospace);font-size:12px;">No hourly readings found for this day.</div>';
      return;
    }

    // Table header
    const hdr = document.createElement('div');
    hdr.style.cssText = 'display:grid;grid-template-columns:1fr 1.2fr 1fr 1fr;gap:4px;padding:8px 14px;background:rgba(30,40,70,0.8);border-radius:8px 8px 0 0;margin-bottom:2px;';
    hdr.innerHTML = `
      <span style="font-size:10px;font-weight:700;font-family:var(--font-mono,monospace);color:rgba(200,220,255,0.8);text-transform:uppercase;letter-spacing:.06em;">Time (PH)</span>
      <span style="font-size:10px;font-weight:700;font-family:var(--font-mono,monospace);color:rgba(200,220,255,0.8);text-transform:uppercase;letter-spacing:.06em;">Meter (m³)</span>
      <span style="font-size:10px;font-weight:700;font-family:var(--font-mono,monospace);color:rgba(200,220,255,0.8);text-transform:uppercase;letter-spacing:.06em;">Consumed</span>
      <span style="font-size:10px;font-weight:700;font-family:var(--font-mono,monospace);color:rgba(200,220,255,0.8);text-transform:uppercase;letter-spacing:.06em;">Liters</span>`;
    list.appendChild(hdr);

    data.readings.forEach((r, i) => {
      const row = document.createElement('div');
      const bg  = i % 2 === 0 ? 'rgba(56,189,248,0.025)' : 'rgba(0,0,0,0.12)';
      row.style.cssText = `display:grid;grid-template-columns:1fr 1.2fr 1fr 1fr;gap:4px;padding:8px 14px;background:${bg};border-bottom:1px solid rgba(255,255,255,0.03);`;
      const hasFlow = r.delta_m3 > 0;
      row.innerHTML = `
        <span style="font-family:var(--font-mono,monospace);font-size:11px;color:var(--text,#e2e8f0);">${r.hour_label}</span>
        <span style="font-family:var(--font-mono,monospace);font-size:11px;color:var(--text-muted,#64748b);">${r.ocr_value.toFixed(4)}</span>
        <span style="font-family:var(--font-mono,monospace);font-size:11px;color:${hasFlow?'var(--cyan,#38bdf8)':'var(--text-muted,#64748b)'};">${hasFlow?'+'+r.delta_m3.toFixed(4):'—'}</span>
        <span style="font-family:var(--font-mono,monospace);font-size:11px;color:${hasFlow?'var(--green,#4ade80)':'var(--text-muted,#64748b)'};">${hasFlow?r.delta_liters.toFixed(1):'—'}</span>`;
      list.appendChild(row);
    });

    // Total row
    const tot = document.createElement('div');
    tot.style.cssText = 'display:grid;grid-template-columns:1fr 1.2fr 1fr 1fr;gap:4px;padding:9px 14px;background:rgba(8,13,26,0.9);border-radius:0 0 8px 8px;';
    tot.innerHTML = `
      <span style="font-family:var(--font-mono,monospace);font-size:11px;font-weight:700;color:rgba(245,197,24,0.9);">TOTAL (${data.reading_count}h)</span>
      <span></span>
      <span style="font-family:var(--font-mono,monospace);font-size:11px;font-weight:700;color:var(--cyan,#38bdf8);">+${data.total_day_m3.toFixed(4)}</span>
      <span style="font-family:var(--font-mono,monospace);font-size:11px;font-weight:700;color:var(--green,#4ade80);">${data.total_day_liters.toFixed(0)} L</span>`;
    list.appendChild(tot);

  } catch(e) {
    console.error('[Hourly]', e);
    summary.innerHTML = '<span style="color:red;">Failed to load hourly data.</span>';
  }
}

/* ── Download daily PDF from hourly data ── */
async function rptDownloadDailyPDF(hourlyData) {
  const dlBtn = document.getElementById('rptDownloadBtn');
  if (dlBtn) { dlBtn.disabled=true; dlBtn.textContent='⏳ Generating…'; }
  try {
    const doc = await buildDailyPDFDoc_fromHourly(hourlyData);
    rptShowView('pdf');
    document.getElementById('rptPdfFrame').src = doc.output('bloburl');
    if (dlBtn) {
      dlBtn.disabled = false;
      dlBtn.textContent = '⬇ Download PDF';
      dlBtn.onclick = () => doc.save(`Daily_Report_Submeter1_${hourlyData.date}.pdf`);
    }
  } catch(e) {
    console.error('[DailyPDF]', e);
    if (dlBtn) { dlBtn.disabled=false; dlBtn.textContent='⬇ Download Daily PDF'; }
  }
}

async function buildDailyPDFDoc_fromHourly(data) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const submeterName = 'Submeter 1';
  const now = new Date();

  const readings  = data.readings || [];
  const total     = data.total_day_m3 || 0;
  const firstVal  = readings.length ? readings[0].ocr_value  : 0;
  const lastVal   = readings.length ? readings[readings.length-1].ocr_value : firstVal;

  let remark = 'Normal — consumption within expected range.';
  let rC = [0,150,80];
  if (!readings.length) { remark='No readings captured today. Check camera or ESP32.'; rC=[100,100,100]; }
  else if (total > 5)   { remark='High Usage — daily consumption above average. Monitor closely.'; rC=[200,120,0]; }

  // Header
  doc.setFillColor(8,13,26); doc.rect(0,0,210,30,'F');
  doc.setTextColor(0,212,255); doc.setFontSize(16); doc.setFont('helvetica','bold');
  doc.text('WATER MONITORING',20,13);
  doc.setFontSize(9); doc.setTextColor(180,200,220);
  doc.text('Daily Water Consumption Report — Hourly Breakdown',20,21);
  doc.setTextColor(150,170,190);
  doc.text(`${submeterName}  |  ${data.date_label}`,20,27);
  doc.setDrawColor(0,212,255); doc.setLineWidth(0.5); doc.line(20,33,190,33);

  // Summary
  let y=43;
  doc.setFontSize(11); doc.setTextColor(0,212,255); doc.setFont('helvetica','bold');
  doc.text('METER READINGS',20,y); y+=10; doc.setFontSize(10);
  [
    ['First Reading',  firstVal.toFixed(4)+' m³'],
    ['Latest Reading', lastVal.toFixed(4)+' m³'],
    ['Total Consumed', total.toFixed(4)+' m³  ('+(total*1000).toFixed(0)+' L)'],
    ['Hourly Readings',readings.length.toString()],
  ].forEach(([l,v])=>{
    doc.setFont('helvetica','bold'); doc.setTextColor(80,80,80); doc.text(l+':',22,y);
    doc.setFont('helvetica','normal'); doc.setTextColor(20,20,20); doc.text(v,100,y); y+=9;
  });
  doc.setDrawColor(220,220,220); doc.line(20,y+2,190,y+2); y+=10;

  // Hourly table
  doc.setFontSize(11); doc.setTextColor(0,212,255); doc.setFont('helvetica','bold');
  doc.text('HOURLY READING LOG (Asia/Manila)',20,y); y+=8;
  doc.setFillColor(30,40,70); doc.rect(20,y,170,8,'F');
  doc.setFontSize(8); doc.setTextColor(200,220,255); doc.setFont('helvetica','bold');
  doc.text('Time (PH)',24,y+5.5); doc.text('Meter (m³)',75,y+5.5);
  doc.text('Consumed (m³)',115,y+5.5); doc.text('Liters',162,y+5.5);
  y+=10; doc.setFont('helvetica','normal'); doc.setFontSize(8);

  if (readings.length) {
    readings.forEach((r,i)=>{
      if(y>265){doc.addPage();y=20;}
      if(i%2===0){doc.setFillColor(245,247,252);doc.rect(20,y-4,170,8,'F');}
      doc.setTextColor(40,40,40);
      doc.text(r.hour_label,24,y+1);
      doc.text(r.ocr_value.toFixed(4),75,y+1);
      doc.text(r.delta_m3>0?'+'+r.delta_m3.toFixed(4):'—',115,y+1);
      doc.text(r.delta_m3>0?r.delta_liters.toFixed(0):'—',162,y+1);
      y+=8;
    });
    y+=2;
    doc.setFillColor(8,13,26); doc.rect(20,y,170,9,'F');
    doc.setTextColor(0,212,255); doc.setFont('helvetica','bold'); doc.setFontSize(8);
    doc.text('TOTAL ('+readings.length+'h)',24,y+6);
    doc.text(total.toFixed(4),115,y+6);
    doc.text((total*1000).toFixed(0),162,y+6);
    y+=14;
  } else {
    doc.setTextColor(150,150,150);
    doc.text('No hourly readings for this day.',24,y+4); y+=14;
  }

  // Remark
  if(y>255){doc.addPage();y=20;}
  doc.setFontSize(11); doc.setTextColor(0,212,255); doc.setFont('helvetica','bold');
  doc.text('STATUS & REMARKS',20,y); y+=10;
  doc.setFillColor(...rC.map(c=>Math.min(255,c*0.1+235)));
  doc.roundedRect(20,y,170,18,3,3,'F');
  doc.setDrawColor(...rC); doc.setLineWidth(0.8); doc.roundedRect(20,y,170,18,3,3,'S');
  doc.setFontSize(9); doc.setTextColor(...rC); doc.setFont('helvetica','bold');
  doc.text('REMARK:',25,y+7); doc.setFont('helvetica','normal');
  doc.text(doc.splitTextToSize(remark,130),55,y+7);

  const fy=doc.internal.pageSize.height-14;
  doc.setDrawColor(200,200,200); doc.line(20,fy,190,fy);
  doc.setFontSize(8); doc.setTextColor(150,150,150);
  doc.text(`Generated by Water Monitoring System — BSU-Lipa  |  ${now.toLocaleString('en-PH',{timeZone:'Asia/Manila'})}`,20,fy+7);
  return doc;
}

/* ── PDF generation for reports modal ── */
async function rptDownloadPDF() {
  if (!_rpt.month || !_rpt.dayData) { alert('Select a month first.'); return; }

  const dlBtn = document.getElementById('rptDownloadBtn');
  if (dlBtn) { dlBtn.disabled = true; dlBtn.textContent = '⏳ Generating…'; }

  try {
    // Build monthly PDF using the same function from the patch
    const doc = await buildMonthlyPDFDoc_forMonth(_rpt.year, _rpt.month, _rpt.dayData);
    _rpt.pdfDoc = doc;

    // Show inline preview
    rptShowView('pdf');
    document.getElementById('rptPdfFrame').src = doc.output('bloburl');

    if (dlBtn) {
      dlBtn.disabled = false;
      dlBtn.textContent = '⬇ Download PDF';
      dlBtn.onclick = () => {
        const sub = 'Submeter1';
        doc.save(`Report_${sub}_${_rpt.dayData.month_name.replace(' ','_')}.pdf`);
      };
    }
  } catch (e) {
    console.error('[Reports] PDF error:', e);
    if (dlBtn) { dlBtn.disabled = false; dlBtn.textContent = '⬇ Download PDF'; }
  }
}

/* ── Monthly PDF builder for any month (not just current) ── */
async function buildMonthlyPDFDoc_forMonth(year, month, dayData) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const submeterName = 'Submeter 1';
  const now = new Date();

  const days      = dayData.days;
  const total     = dayData.total_m3;
  const baseline  = dayData.baseline;
  const activeDays = days.filter(d => d.consumption_m3 > 0).length;
  const avgDaily  = activeDays > 0 ? total / activeDays : 0;

  let remark = 'Normal month — consumption within expected range.';
  let remarkColor = [0, 150, 80];
  if (total === 0) { remark = 'No data recorded this month.'; remarkColor = [100,100,100]; }
  else if (avgDaily > 3) { remark = 'High monthly usage — average daily above expected range.'; remarkColor = [200,120,0]; }

  // Header
  doc.setFillColor(8,13,26); doc.rect(0,0,210,30,'F');
  doc.setTextColor(245,197,24); doc.setFontSize(16); doc.setFont('helvetica','bold');
  doc.text('WATER MONITORING',20,13);
  doc.setFontSize(9); doc.setTextColor(180,200,220);
  doc.text('Monthly Water Consumption Report',20,21);
  doc.setTextColor(150,170,190);
  doc.text(`${submeterName}  |  ${dayData.month_name}`,20,27);
  doc.setDrawColor(245,197,24); doc.setLineWidth(0.5); doc.line(20,33,190,33);

  // Summary
  let y = 43;
  doc.setFontSize(11); doc.setTextColor(245,197,24); doc.setFont('helvetica','bold');
  doc.text('MONTHLY SUMMARY',20,y); y+=10; doc.setFontSize(10);
  [
    ['Month',             dayData.month_name],
    ['Total Consumption', total.toFixed(3)+' m³  ('+(total*1000).toFixed(0)+' L)'],
    ['Average Daily',     avgDaily.toFixed(3)+' m³/day'],
    ['Active Days',       activeDays+' of '+days.length+' days'],
    ['Baseline',          baseline+' m³'],
  ].forEach(([l,v])=>{
    doc.setFont('helvetica','bold'); doc.setTextColor(80,80,80); doc.text(l+':',22,y);
    doc.setFont('helvetica','normal'); doc.setTextColor(20,20,20); doc.text(v,100,y);
    y+=9;
  });
  doc.setDrawColor(220,220,220); doc.line(20,y+2,190,y+2); y+=10;

  // Daily breakdown table
  doc.setFontSize(11); doc.setTextColor(245,197,24); doc.setFont('helvetica','bold');
  doc.text('DAILY BREAKDOWN',20,y); y+=8;
  doc.setFillColor(30,40,70); doc.rect(20,y,170,8,'F');
  doc.setFontSize(8); doc.setTextColor(200,220,255); doc.setFont('helvetica','bold');
  doc.text('Day',24,y+5.5); doc.text('Date',45,y+5.5);
  doc.text('Meter (m³)',85,y+5.5); doc.text('Consumed',140,y+5.5); doc.text('Liters',168,y+5.5);
  y+=10;
  doc.setFont('helvetica','normal'); doc.setFontSize(8);
  const MA2=['','Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  days.forEach((d,i)=>{
    if(y>265){doc.addPage();y=20;}
    const has=d.consumption_m3>0||d.meter_reading!==null;
    if(i%2===0){doc.setFillColor(has?245:250,has?247:250,has?252:250);doc.rect(20,y-4,170,8,'F');}
    doc.setTextColor(has?40:160,40,40);
    doc.text('Day '+d.day,24,y+1);
    doc.text(MA2[month]+' '+d.day,45,y+1);
    doc.text(d.meter_reading!==null?d.meter_reading.toFixed(3):'—',85,y+1);
    doc.text(d.consumption_m3>0?'+'+d.consumption_m3.toFixed(3):'—',140,y+1);
    doc.text(d.consumption_m3>0?d.consumption_liters.toFixed(0):'—',168,y+1);
    y+=8;
  });
  y+=2;
  doc.setFillColor(8,13,26); doc.rect(20,y,170,9,'F');
  doc.setTextColor(245,197,24); doc.setFont('helvetica','bold'); doc.setFontSize(8);
  doc.text('MONTHLY TOTAL',24,y+6);
  doc.text(total.toFixed(3),140,y+6);
  doc.text((total*1000).toFixed(0),168,y+6);
  y+=14;

  // Remark
  if(y>255){doc.addPage();y=20;}
  doc.setFontSize(11); doc.setTextColor(245,197,24); doc.setFont('helvetica','bold');
  doc.text('REMARKS',20,y); y+=10;
  doc.setFillColor(...remarkColor.map(c=>Math.min(255,c*0.1+235)));
  doc.roundedRect(20,y,170,20,3,3,'F');
  doc.setDrawColor(...remarkColor); doc.setLineWidth(0.8); doc.roundedRect(20,y,170,20,3,3,'S');
  doc.setFontSize(9); doc.setTextColor(...remarkColor); doc.setFont('helvetica','bold');
  doc.text('REMARK:',25,y+8); doc.setFont('helvetica','normal');
  doc.text(doc.splitTextToSize(remark,125),55,y+8);

  // Footer
  const footerY=doc.internal.pageSize.height-14;
  doc.setDrawColor(200,200,200); doc.line(20,footerY,190,footerY);
  doc.setFontSize(8); doc.setTextColor(150,150,150);
  doc.text(`Generated by Water Monitoring System — BSU-Lipa  |  ${now.toLocaleString('en-PH',{timeZone:'Asia/Manila'})}`,20,footerY+7);
  return doc;
}

/* ══════════════════════════════════════════════════
   manualCapture — fetch JPEG from ESP32 → upload to
   server → Gemini OCR runs once → DB save → display
══════════════════════════════════════════════════ */
async function manualCapture(btn) {
  // Resolve ESP32 IP
  let ip = buildingIPs[currentBuilding] || '';
  if (!ip) {
    const inp = document.getElementById('esp32IpInput' + currentBuilding);
    if (inp) ip = inp.value.trim();
  }
  if (!ip) {
    try {
      const r = await apiFetch('/api/esp32/current-ip?submeter_id=1');
      if (r.ok) { const d = await r.json(); ip = d.ip || ''; }
    } catch(e) {}
  }
  if (!ip) {
    alert('No ESP32 IP configured.\n\nGo to Settings → Device Settings and enter the ESP32 IP address.');
    return;
  }

  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="cb-icon">⏳</span> Capturing…'; }
  _setDashStatus('Capturing…', 'var(--gold,#fbbf24)');

  try {
    /* ── Step 1: grab JPEG from ESP32 via Railway proxy ── */
    const imgRes = await fetch('/api/proxy/capture?ip=' + ip + '&t=' + Date.now(),
                               { signal: AbortSignal.timeout(15000) });
    if (!imgRes.ok) throw new Error('ESP32 HTTP ' + imgRes.status + ' — is the device online?');
    const blob = await imgRes.blob();
    if (!blob.size) throw new Error('Empty image — camera not initialised?');

    /* Show the raw capture immediately in the ring */
    _showBlobInRing(blob);
    if (btn) btn.innerHTML = '<span class="cb-icon">🤖</span> Running OCR…';

    /* ── Step 2: upload to server — Gemini OCR + DB save ── */
    const uploadRes = await fetch('/api/esp32/image-upload', {
      method:  'POST',
      headers: { 'Content-Type': 'image/jpeg', 'X-Api-Key': 'mysecret123', 'X-Submeter-ID': '1' },
      body:    blob,
      signal:  AbortSignal.timeout(55000),
    });
    const result = await uploadRes.json();

    if (uploadRes.status === 201) {
      const ocr  = result.ocr_value !== undefined ? parseFloat(result.ocr_value).toFixed(3) + ' m³' : '—';
      const conf = result.confidence || '?';
      _updateDashReading(ocr, conf);
      if (btn) { btn.innerHTML = '<span class="cb-icon">✅</span> Captured!'; }
      /* Reload from DB so we show the permanently saved URL */
      setTimeout(fetchLatestServerImage, 2000);
      setTimeout(() => { if(btn){ btn.disabled=false; btn.innerHTML='<span class="cb-icon">📷</span> Manual Capture'; } }, 3500);

    } else if (uploadRes.status === 422) {
      _updateDashReading('—', '—', '⚠ OCR failed — improve lighting');
      if (btn) { btn.disabled=false; btn.innerHTML='<span class="cb-icon">📷</span> Manual Capture'; }
    } else if (uploadRes.status === 401) {
      _updateDashReading('—', '—', '✗ Auth error — check ESP32_UPLOAD_KEY on Railway');
      if (btn) { btn.disabled=false; btn.innerHTML='<span class="cb-icon">📷</span> Manual Capture'; }
    } else {
      _updateDashReading('—', '—', '✗ Upload failed HTTP ' + uploadRes.status);
      if (btn) { btn.disabled=false; btn.innerHTML='<span class="cb-icon">📷</span> Manual Capture'; }
    }

  } catch(e) {
    const msg = e.name === 'TimeoutError' ? 'Timeout — ESP32 offline?' : e.message;
    _updateDashReading('—', '—', '✗ ' + msg);
    _setDashStatus('Offline', 'var(--red,#f87171)');
    if (btn) { btn.disabled=false; btn.innerHTML='<span class="cb-icon">📷</span> Manual Capture'; }
  }
}

/* ── Dash helpers ── */
function _showBlobInRing(blob) {
  const burl = URL.createObjectURL(blob);
  const img  = document.getElementById('captureImg');
  const ph   = document.getElementById('capturePlaceholder');
  const ts   = new Date().toLocaleTimeString('en-PH', { timeZone:'Asia/Manila', hour:'2-digit', minute:'2-digit', hour12:true });
  if (img) {
    img.src = burl; img.style.display = 'block';
    img.classList.remove('new-frame'); void img.offsetWidth; img.classList.add('new-frame');
    setTimeout(() => URL.revokeObjectURL(burl), 120000);
  }
  if (ph)  ph.style.display = 'none';
  const tsEl = document.getElementById('captureTimestamp');
  const tsOv = document.getElementById('captureTimestampOverlay');
  const tsOvVal = document.getElementById('captureTimestampOverlayVal');
  if (tsEl) tsEl.textContent = ts;
  if (tsOv) tsOv.style.display = 'block';
  if (tsOvVal) tsOvVal.textContent = ts;
  /* also update main dashboard captureImg alias */
  const mainPh = document.getElementById('capturePlaceholder');
  if (mainPh) mainPh.style.display = 'none';
}

function _updateDashReading(ocrStr, conf, note) {
  const mrd = document.getElementById('meterReadingDisplay');
  const ael = document.getElementById('aiEdgeLastValue');
  const confEl = document.getElementById('aiEdgeTimestamp');
  const badge  = document.getElementById('captureOcrBadge');
  const fall   = document.getElementById('captureOcrFallback');
  if (mrd) mrd.textContent = ocrStr.replace(' m³','');
  if (ael) ael.textContent = ocrStr;
  if (confEl) {
    confEl.textContent = conf;
    confEl.style.color = conf==='high'?'var(--green)':conf==='medium'?'var(--gold)':'var(--text-muted)';
  }
  const txt = note || ('🤖 ' + ocrStr + (conf && conf!=='—' ? '  (' + conf + ')' : ''));
  if (badge) { badge.textContent = txt; badge.style.display = 'inline'; }
  if (fall)  { fall.style.display = 'none'; }
  _setDashStatus(ocrStr !== '—' ? 'Online' : 'Offline', ocrStr !== '—' ? 'var(--green,#4ade80)' : 'var(--red,#f87171)');
}

function _setDashStatus(label, color) {
  const el = document.getElementById('deviceStatusDisplay');
  if (!el) return;
  el.innerHTML = '<span class="status-dot" style="background:' + color + ';"></span>' + label;
  el.style.color = color;
}

/* ══════════════════════════════════════════════════
   OCR BADGE MIRROR
══════════════════════════════════════════════════ */
(function patchOcrBadge() {
  const observer = new MutationObserver(() => {
    const badge    = document.getElementById('captureOcrBadge');
    const fallback = document.getElementById('captureOcrFallback');
    if (!badge || !fallback) return;
    const txt = badge.textContent.trim();
    if (txt) { fallback.textContent = txt; fallback.style.display = 'none'; }
  });
  document.addEventListener('DOMContentLoaded', () => {
    const badge = document.getElementById('captureOcrBadge');
    if (badge) observer.observe(badge, { childList:true, characterData:true, subtree:true });
  });
})();

/* ══════════════════════════════════════════════════
   COMPAT STUBS
══════════════════════════════════════════════════ */
function previewDailyPDF()          { openReportsModal(); }
function previewMonthlyPDFCurrent() { openReportsModal(); }
function closeDailyPdfModal()   { const m=document.getElementById('dailyPdfModal');   if(m){m.style.cssText='';m.classList.remove('show');}const f=document.getElementById('dailyPdfFrame');   if(f)f.src=''; }
function closeMonthlyPdfModal() { const m=document.getElementById('monthlyPdfModal'); if(m){m.style.cssText='';m.classList.remove('show');}const f=document.getElementById('monthlyPdfFrame'); if(f)f.src=''; }
async function generateDailyPDF()          { const doc=await buildDailyPDFDoc(); doc.save(`Daily_Report_${'Submeter1'}_${new Date().toISOString().slice(0,10)}.pdf`); }
async function downloadMonthlyPDFCurrent() { openReportsModal(); }
function openDeviceSettings() {
  const ipA=buildingIPs['A']||''; const ipB=buildingIPs['B']||'';
  const inpA=document.getElementById('esp32IpInputA'); const inpB=document.getElementById('esp32IpInputB');
  if(inpA) inpA.value=ipA; if(inpB) inpB.value=ipB;
  const blA=document.getElementById('baselineInputA'); const blB=document.getElementById('baselineInputB');
  if(blA) blA.value=buildings&&buildings.A?(buildings.A.baseline||0):0;
  if(blB) blB.value=buildings&&buildings.B?(buildings.B.baseline||0):0;
  const modal=document.getElementById('deviceSettingsModal'); if(modal) modal.classList.add('show');
}
function closeDeviceSettings() { const modal=document.getElementById('deviceSettingsModal'); if(modal) modal.classList.remove('show'); }

/* ══════════════════════════════════════════════════
   fetchLatestServerImage
   Polls /api/images/latest and updates the ring image
   only when a newer capture is available in the DB.
   Image persists on screen until replaced.
══════════════════════════════════════════════════ */
let _lastImageId = null;

async function fetchLatestServerImage() {
  try {
    const subId = currentBuilding === 'A' ? 1 : 2;
    const res   = await apiFetch('/api/images/latest?submeter_id=' + subId);
    if (!res.ok) return;
    const data = await res.json();
    if (!data || data.id === _lastImageId) return;
    _lastImageId = data.id;

    const captureImg  = document.getElementById('captureImg');
    const placeholder = document.getElementById('capturePlaceholder');
    const tsEl        = document.getElementById('captureTimestamp');
    const tsOv        = document.getElementById('captureTimestampOverlay');
    if (!captureImg) return;

    if (data.image_url) {
      /* Verify the file still exists (Railway resets static dir on redeploy) */
      const probe = new Image();
      probe.onload = () => {
        captureImg.src = data.image_url;
        captureImg.style.display = 'block';
        captureImg.classList.remove('new-frame'); void captureImg.offsetWidth; captureImg.classList.add('new-frame');
        if (placeholder) placeholder.style.display = 'none';

        const ts = data.captured_at
          ? new Date(data.captured_at).toLocaleTimeString('en-PH',{timeZone:'Asia/Manila',hour:'2-digit',minute:'2-digit',hour12:true})
          : '—';
        if (tsEl) tsEl.textContent = ts;
        if (tsOv) tsOv.style.display = 'block';
        const tsOvVal2 = document.getElementById('captureTimestampOverlayVal');
        if (tsOvVal2) tsOvVal2.textContent = ts;
      };
      probe.onerror = () => {
        /* File gone after redeploy — show a note but keep existing image if any */
        if (placeholder && captureImg.style.display === 'none') {
          placeholder.style.display = 'flex';
          placeholder.innerHTML = '<span style="font-size:26px;">🗄️</span><span>Last image expired</span><span style="font-size:10px;opacity:.5;">Click Manual Capture for a fresh photo</span>';
        }
      };
      probe.src = data.image_url;
    }

    /* Update reading displays */
    if (data.ocr_value !== null && data.ocr_value !== undefined) {
      const ocrStr = parseFloat(data.ocr_value).toFixed(3) + ' m³';
      const conf   = data.confidence || '?';
      _updateDashReading(ocrStr, conf);

      /* Push reading to chart */
      const reading = parseFloat(data.ocr_value);
      if (!isNaN(reading) && reading > 0) {
        const prev = ocrPreviousValue[currentBuilding];
        if (prev !== undefined && reading > prev) processReading(prev, reading);
        else if (prev === undefined) {
          ocrPreviousValue[currentBuilding] = reading;
          const ael = document.getElementById('aiEdgeLastValue');
          if (ael) ael.textContent = ocrStr;
        }
        ocrPreviousValue[currentBuilding] = reading;
      }
    }

    /* Cache for submeter switch */
    captureCache[currentBuilding] = {
      src:        data.image_url || '',
      timestamp:  tsEl ? tsEl.textContent : '',
      ocrText:    document.getElementById('captureOcrBadge') ? document.getElementById('captureOcrBadge').textContent : '',
      ocrDisplay: 'inline',
    };

  } catch(e) {
    console.warn('[fetchLatestServerImage]', e.message);
  }
}

/* Poll every 5 minutes — picks up hourly ESP32 uploads automatically */
setInterval(fetchLatestServerImage, 30 * 1000); // poll every 30 seconds
/* Load immediately after login (10 s delay so token is ready) */
setTimeout(fetchLatestServerImage, 2000); // load image 2s after login

/* ── silence AI reco calls (panel removed) ── */
function loadDashRecommendations() {}

/* ══════════════════════════════════════════════════
   ESP32 Online/Offline Status Checker
   Calls /api/esp32/public-status every 5 minutes
   Shows green = online (captured within 2hrs)
   Shows gray  = offline/sleeping
══════════════════════════════════════════════════ */
async function checkESP32Status() {
  try {
    const res  = await fetch('/api/esp32/public-status');
    if (!res.ok) return;
    const data = await res.json();

    const dot  = document.getElementById('espStatusDot');
    const txt  = document.getElementById('espStatusText');
    const next = document.getElementById('nextCaptureDisplay');

    if (!dot || !txt) return;

    if (data.online) {
      dot.style.background = '#4ade80';  // green
      txt.textContent = 'Online';
      txt.style.color = '#4ade80';
    } else {
      dot.style.background = '#64748b';  // gray
      txt.textContent = 'Sleeping (auto)';
      txt.style.color = '#64748b';
    }

    // "Next Capture" sidebar row: show the ACTUAL next top-of-hour clock
    // time (e.g. "11:00 AM"), not "Every 1 hour" or "Last seen". The user
    // wants a concrete next-time, not a frequency.
    if (next) {
      try {
        const nxt = _getNextCaptureTime();   // {time, secs}
        next.textContent = nxt.time.toLocaleTimeString('en-PH', {
          timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit', hour12: true
        });
      } catch (_e) {
        // graceful fallback if _getNextCaptureTime isn't loaded yet
        next.textContent = 'Every 1 hour';
      }
    }

    if (data.confidence) {
      const conf = document.getElementById('aiEdgeTimestamp');
      if (conf) conf.textContent = data.confidence;
    }

  } catch(e) {
    console.warn('[checkESP32Status]', e.message);
  }
}

/* Check status on load and every 5 minutes */
setTimeout(checkESP32Status, 5000);
setInterval(checkESP32Status, 5 * 60 * 1000);

/* Independently refresh the "Next Capture" clock every 30 seconds — it ticks
   over when the current hour rolls past. This keeps the sidebar accurate
   even between the 5-minute ESP32 status polls. */
function _refreshNextCaptureLabel() {
  const next = document.getElementById('nextCaptureDisplay');
  if (!next) return;
  try {
    const nxt = _getNextCaptureTime();
    next.textContent = nxt.time.toLocaleTimeString('en-PH', {
      timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit', hour12: true
    });
  } catch (_e) {}
}
setTimeout(_refreshNextCaptureLabel, 500);
setInterval(_refreshNextCaptureLabel, 30 * 1000);

/* ══════════════════════════════════════════════════
   Baseline Modal Functions
══════════════════════════════════════════════════ */
function openBaselineModal() {
  const modal = document.getElementById('baselineModal');
  if (modal) modal.style.display = 'flex';
}

async function saveBaseline() {
  const val = parseFloat(document.getElementById('baselineInput').value);
  const msg = document.getElementById('baselineMsg');
  if (isNaN(val) || val < 0) {
    msg.style.color = '#f87171';
    msg.textContent = 'Please enter a valid number (e.g. 30.554)';
    return;
  }
  const subId = currentBuilding === 'A' ? 1 : 2;
  try {
    const res = await apiFetch('/api/consumption/baseline', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ submeter_id: subId, baseline: val }),
    });
    if (res.ok) {
      msg.style.color = '#4ade80';
      msg.textContent = '✓ Baseline saved! Consumption resets from ' + val.toFixed(3) + ' m³';
      const disp = document.getElementById('baselineDisplay');
      if (disp) disp.textContent = val.toFixed(3) + ' m³';
      setTimeout(() => {
        document.getElementById('baselineModal').style.display = 'none';
        msg.textContent = '';
      }, 2000);
    } else {
      msg.style.color = '#f87171';
      msg.textContent = 'Failed to save. Try again.';
    }
  } catch(e) {
    msg.style.color = '#f87171';
    msg.textContent = 'Error: ' + e.message;
  }
}

/* Load baseline on dashboard load */
async function loadBaseline() {
  try {
    const subId = currentBuilding === 'A' ? 1 : 2;
    const res = await apiFetch('/api/consumption/baseline?submeter_id=' + subId);
    if (!res.ok) return;
    const data = await res.json();
    const disp = document.getElementById('baselineDisplay');
    if (disp && data.baseline !== undefined) {
      disp.textContent = parseFloat(data.baseline).toFixed(3) + ' m³';
    }
  } catch(e) {}
}

setTimeout(loadBaseline, 3000);

/* ══════════════════════════════════════════════════
   IP Modal Functions
══════════════════════════════════════════════════ */
function openIpModal() {
  // Pre-fill with saved values from ESP_IP_MAP if available
  const a = localStorage.getItem('esp_ip_a') || '';
  const b = localStorage.getItem('esp_ip_b') || '';
  const ia = document.getElementById('ipInputA');
  const ib = document.getElementById('ipInputB');
  if (ia) ia.value = a;
  if (ib) ib.value = b;
  const modal = document.getElementById('ipModal');
  if (modal) modal.style.display = 'flex';
}

async function saveIpSettings() {
  const ipA = (document.getElementById('ipInputA').value || '').trim();
  const ipB = (document.getElementById('ipInputB').value || '').trim();
  const msg = document.getElementById('ipMsg');

  if (!ipA) {
    msg.style.color = '#f87171';
    msg.textContent = 'Submeter 1 IP is required.';
    return;
  }

  // Save to localStorage for UI use
  localStorage.setItem('esp_ip_a', ipA);
  if (ipB) localStorage.setItem('esp_ip_b', ipB);

  // Also update hidden sidebar inputs for JS compat
  const sia = document.getElementById('sidebarIpA');
  const sib = document.getElementById('sidebarIpB');
  if (sia) sia.value = ipA;
  if (sib && ipB) sib.value = ipB;

  // Register the IP with the server
  try {
    const token = localStorage.getItem('authToken') || sessionStorage.getItem('authToken') || '';
    const res = await fetch('/api/esp32/register-ip', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': 'mysecret123',
      },
      body: JSON.stringify({ ip: ipA, submeter_id: 1 }),
    });
    if (res.ok) {
      msg.style.color = '#4ade80';
      msg.textContent = '✓ IP saved! ESP32 at ' + ipA + ' registered for Submeter 1.';
    } else {
      msg.style.color = '#fbbf24';
      msg.textContent = '✓ IP saved locally. Server registration pending.';
    }
  } catch(e) {
    msg.style.color = '#fbbf24';
    msg.textContent = '✓ IP saved locally: ' + ipA;
  }

  setTimeout(() => {
    document.getElementById('ipModal').style.display = 'none';
    msg.textContent = '';
  }, 2000);
}

/* Load saved IP on page load */
(function loadSavedIp() {
  const a = localStorage.getItem('esp_ip_a');
  const b = localStorage.getItem('esp_ip_b');
  if (a) { const el = document.getElementById('sidebarIpA'); if (el) el.value = a; }
  if (b) { const el = document.getElementById('sidebarIpB'); if (el) el.value = b; }
})();

/* ══════════════════════════════════════════════════════════════════
   DAILY & MONTHLY REPORT DOWNLOAD MODALS  (single-submeter system)
   --------------------------------------------------------------
   • openDailyReportModal()   — pick a date, then PDF or CSV
   • openMonthlyReportModal() — pick a month, then PDF or CSV
   PDFs are built client-side via jsPDF (reuses existing builders).
   CSVs are streamed by /api/reports/{daily,monthly}.csv.
══════════════════════════════════════════════════════════════════ */

const REPORT_SUBMETER_ID = 1;

/* ── helpers ───────────────────────────────────────────────────── */
function _phTodayISO() {
  // YYYY-MM-DD in Asia/Manila — works regardless of browser TZ
  const fmt = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  return fmt; // already YYYY-MM-DD
}
function _phThisMonthISO() {
  return _phTodayISO().slice(0, 7); // YYYY-MM
}
function _setReportMsg(elId, text, color) {
  const el = document.getElementById(elId);
  if (!el) return;
  el.textContent = text || '';
  el.style.color = color || 'var(--text-muted, #64748b)';
}

/* ── Daily Report modal ───────────────────────────────────────── */
function openDailyReportModal() {
  const modal = document.getElementById('dailyReportModal');
  const inp   = document.getElementById('dailyReportDateInput');
  if (!modal || !inp) return;
  // Default to today (PH); cap max at today
  const today = _phTodayISO();
  if (!inp.value) inp.value = today;
  inp.max = today;
  _setReportMsg('dailyReportMsg', '', '');
  _updateDailyReportPreview();
  inp.onchange = _updateDailyReportPreview;
  modal.style.display = 'flex';
}

function closeDailyReportModal() {
  const modal = document.getElementById('dailyReportModal');
  if (modal) modal.style.display = 'none';
}

async function _updateDailyReportPreview() {
  const inp = document.getElementById('dailyReportDateInput');
  const prev = document.getElementById('dailyReportPreview');
  if (!inp || !prev) return;
  const dateStr = inp.value;
  if (!dateStr) {
    prev.textContent = 'Pick a date and choose a format below.';
    prev.style.color = 'var(--text-muted, #64748b)';
    return;
  }
  prev.textContent = '⏳ Checking data for ' + dateStr + '…';
  prev.style.color = 'var(--text-muted, #64748b)';
  try {
    const res = await apiFetch(
      '/api/consumption/history/hours?submeter_id=' + REPORT_SUBMETER_ID + '&date=' + dateStr
    );
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const count = data.reading_count || 0;
    const m3    = data.total_day_m3  || 0;
    if (count === 0) {
      prev.textContent = '⚠ No readings recorded for ' + (data.date_label || dateStr) + '. The report will be empty.';
      prev.style.color = 'var(--gold, #fbbf24)';
    } else {
      prev.textContent = '✓ ' + count + ' reading' + (count === 1 ? '' : 's') + ' · '
                       + m3.toFixed(3) + ' m³ (' + (m3 * 1000).toFixed(0) + ' L) on ' + (data.date_label || dateStr);
      prev.style.color = 'var(--green, #4ade80)';
    }
  } catch (e) {
    prev.textContent = '⚠ Could not preview: ' + e.message;
    prev.style.color = 'var(--gold, #fbbf24)';
  }
}

async function downloadDailyReportPDF() {
  const inp  = document.getElementById('dailyReportDateInput');
  const pdfBtn = document.getElementById('dailyDownloadPdfBtn');
  const csvBtn = document.getElementById('dailyDownloadCsvBtn');
  if (!inp || !inp.value) {
    _setReportMsg('dailyReportMsg', '⚠ Please select a date first.', 'var(--gold, #fbbf24)');
    return;
  }
  const dateStr = inp.value;

  if (pdfBtn) { pdfBtn.disabled = true; pdfBtn.style.opacity = '0.6'; pdfBtn.innerHTML = '<span style="font-size:15px;">⏳</span> Generating…'; }
  if (csvBtn) csvBtn.disabled = true;
  _setReportMsg('dailyReportMsg', '⏳ Building PDF for ' + dateStr + '…', 'var(--cyan, #38bdf8)');

  try {
    const res = await apiFetch(
      '/api/consumption/history/hours?submeter_id=' + REPORT_SUBMETER_ID + '&date=' + dateStr
    );
    if (!res.ok) throw new Error('Failed to load data (HTTP ' + res.status + ')');
    const data = await res.json();

    if (typeof buildDailyPDFDoc_fromHourly !== 'function') {
      throw new Error('PDF builder not available');
    }
    const doc = await buildDailyPDFDoc_fromHourly(data);
    doc.save('Daily_Report_Submeter1_' + dateStr + '.pdf');

    _setReportMsg('dailyReportMsg', '✓ PDF downloaded.', 'var(--green, #4ade80)');
  } catch (e) {
    console.error('[DailyReport PDF]', e);
    _setReportMsg('dailyReportMsg', '⚠ ' + e.message, '#f87171');
  } finally {
    if (pdfBtn) { pdfBtn.disabled = false; pdfBtn.style.opacity = '1'; pdfBtn.innerHTML = '<span style="font-size:15px;">📄</span> Download PDF'; }
    if (csvBtn) csvBtn.disabled = false;
  }
}

async function downloadDailyReportCSV() {
  const inp  = document.getElementById('dailyReportDateInput');
  const pdfBtn = document.getElementById('dailyDownloadPdfBtn');
  const csvBtn = document.getElementById('dailyDownloadCsvBtn');
  if (!inp || !inp.value) {
    _setReportMsg('dailyReportMsg', '⚠ Please select a date first.', 'var(--gold, #fbbf24)');
    return;
  }
  const dateStr = inp.value;

  if (csvBtn) { csvBtn.disabled = true; csvBtn.style.opacity = '0.6'; csvBtn.innerHTML = '<span style="font-size:15px;">⏳</span> Generating…'; }
  if (pdfBtn) pdfBtn.disabled = true;
  _setReportMsg('dailyReportMsg', '⏳ Building CSV for ' + dateStr + '…', 'var(--cyan, #38bdf8)');

  try {
    const url = '/api/reports/daily.csv?submeter_id=' + REPORT_SUBMETER_ID + '&date=' + encodeURIComponent(dateStr);
    const res = await apiFetch(url);
    if (!res.ok) {
      let detail = 'HTTP ' + res.status;
      try { const j = await res.json(); if (j && j.error) detail = j.error; } catch (_) {}
      throw new Error(detail);
    }
    const blob = await res.blob();
    const burl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = burl;
    a.download = 'Daily_Report_Submeter1_' + dateStr + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(burl), 5000);

    _setReportMsg('dailyReportMsg', '✓ CSV downloaded.', 'var(--green, #4ade80)');
  } catch (e) {
    console.error('[DailyReport CSV]', e);
    _setReportMsg('dailyReportMsg', '⚠ ' + e.message, '#f87171');
  } finally {
    if (csvBtn) { csvBtn.disabled = false; csvBtn.style.opacity = '1'; csvBtn.innerHTML = '<span style="font-size:15px;">📊</span> Download CSV'; }
    if (pdfBtn) pdfBtn.disabled = false;
  }
}

/* ── Monthly Report modal (legacy) ─────────────────────────────
   Sidebar's "Monthly History Report" button was merged into the
   unified "Monthly Report" (a.k.a. Browse All Reports) since both
   produced the same monthly data. Legacy callers are redirected
   to keep external links / bookmarks working. */
function openMonthlyReportModal() {
  if (typeof openReportsModal === 'function') {
    return openReportsModal();
  }
  // Fallback to the old modal if openReportsModal somehow isn't loaded.
  const modal = document.getElementById('monthlyReportModal');
  const inp   = document.getElementById('monthlyReportMonthInput');
  if (!modal || !inp) return;
  const thisMonth = _phThisMonthISO();
  if (!inp.value) inp.value = thisMonth;
  inp.max = thisMonth;
  _setReportMsg('monthlyReportMsg', '', '');
  _updateMonthlyReportPreview();
  inp.onchange = _updateMonthlyReportPreview;
  modal.style.display = 'flex';
}

function closeMonthlyReportModal() {
  const modal = document.getElementById('monthlyReportModal');
  if (modal) modal.style.display = 'none';
}

async function _updateMonthlyReportPreview() {
  const inp = document.getElementById('monthlyReportMonthInput');
  const prev = document.getElementById('monthlyReportPreview');
  if (!inp || !prev) return;
  const m = inp.value;
  if (!m || !/^\d{4}-\d{2}$/.test(m)) {
    prev.textContent = 'Pick a month and choose a format below.';
    prev.style.color = 'var(--text-muted, #64748b)';
    return;
  }
  const [year, month] = m.split('-').map(Number);
  prev.textContent = '⏳ Checking data for ' + m + '…';
  prev.style.color = 'var(--text-muted, #64748b)';
  try {
    const res = await apiFetch(
      '/api/consumption/history/days?submeter_id=' + REPORT_SUBMETER_ID + '&year=' + year + '&month=' + month
    );
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const total = data.total_m3 || 0;
    const active = (data.days || []).filter(d => d.consumption_m3 > 0).length;
    if (active === 0 && total === 0) {
      prev.textContent = '⚠ No data recorded for ' + (data.month_name || m) + '. The report will be empty.';
      prev.style.color = 'var(--gold, #fbbf24)';
    } else {
      prev.textContent = '✓ ' + (data.month_name || m) + ' · ' + total.toFixed(3)
                       + ' m³ across ' + active + ' active day' + (active === 1 ? '' : 's');
      prev.style.color = 'var(--green, #4ade80)';
    }
  } catch (e) {
    prev.textContent = '⚠ Could not preview: ' + e.message;
    prev.style.color = 'var(--gold, #fbbf24)';
  }
}

async function downloadMonthlyReportPDF() {
  const inp = document.getElementById('monthlyReportMonthInput');
  const pdfBtn = document.getElementById('monthlyDownloadPdfBtn');
  const csvBtn = document.getElementById('monthlyDownloadCsvBtn');
  if (!inp || !inp.value || !/^\d{4}-\d{2}$/.test(inp.value)) {
    _setReportMsg('monthlyReportMsg', '⚠ Please select a month first.', 'var(--gold, #fbbf24)');
    return;
  }
  const [year, month] = inp.value.split('-').map(Number);

  if (pdfBtn) { pdfBtn.disabled = true; pdfBtn.style.opacity = '0.6'; pdfBtn.innerHTML = '<span style="font-size:15px;">⏳</span> Generating…'; }
  if (csvBtn) csvBtn.disabled = true;
  _setReportMsg('monthlyReportMsg', '⏳ Building PDF for ' + inp.value + '…', 'var(--cyan, #38bdf8)');

  try {
    const res = await apiFetch(
      '/api/consumption/history/days?submeter_id=' + REPORT_SUBMETER_ID + '&year=' + year + '&month=' + month
    );
    if (!res.ok) throw new Error('Failed to load data (HTTP ' + res.status + ')');
    const data = await res.json();

    if (typeof buildMonthlyPDFDoc_forMonth !== 'function') {
      throw new Error('PDF builder not available');
    }
    const doc = await buildMonthlyPDFDoc_forMonth(year, month, data);
    doc.save('Monthly_Report_Submeter1_' + year + '-' + String(month).padStart(2, '0') + '.pdf');

    _setReportMsg('monthlyReportMsg', '✓ PDF downloaded.', 'var(--green, #4ade80)');
  } catch (e) {
    console.error('[MonthlyReport PDF]', e);
    _setReportMsg('monthlyReportMsg', '⚠ ' + e.message, '#f87171');
  } finally {
    if (pdfBtn) { pdfBtn.disabled = false; pdfBtn.style.opacity = '1'; pdfBtn.innerHTML = '<span style="font-size:15px;">📄</span> Download PDF'; }
    if (csvBtn) csvBtn.disabled = false;
  }
}

async function downloadMonthlyReportCSV() {
  const inp = document.getElementById('monthlyReportMonthInput');
  const pdfBtn = document.getElementById('monthlyDownloadPdfBtn');
  const csvBtn = document.getElementById('monthlyDownloadCsvBtn');
  if (!inp || !inp.value || !/^\d{4}-\d{2}$/.test(inp.value)) {
    _setReportMsg('monthlyReportMsg', '⚠ Please select a month first.', 'var(--gold, #fbbf24)');
    return;
  }
  const [year, month] = inp.value.split('-').map(Number);

  if (csvBtn) { csvBtn.disabled = true; csvBtn.style.opacity = '0.6'; csvBtn.innerHTML = '<span style="font-size:15px;">⏳</span> Generating…'; }
  if (pdfBtn) pdfBtn.disabled = true;
  _setReportMsg('monthlyReportMsg', '⏳ Building CSV for ' + inp.value + '…', 'var(--cyan, #38bdf8)');

  try {
    const url = '/api/reports/monthly.csv?submeter_id=' + REPORT_SUBMETER_ID
              + '&year=' + year + '&month=' + month;
    const res = await apiFetch(url);
    if (!res.ok) {
      let detail = 'HTTP ' + res.status;
      try { const j = await res.json(); if (j && j.error) detail = j.error; } catch (_) {}
      throw new Error(detail);
    }
    const blob = await res.blob();
    const burl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = burl;
    a.download = 'Monthly_Report_Submeter1_' + year + '-' + String(month).padStart(2, '0') + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(burl), 5000);

    _setReportMsg('monthlyReportMsg', '✓ CSV downloaded.', 'var(--green, #4ade80)');
  } catch (e) {
    console.error('[MonthlyReport CSV]', e);
    _setReportMsg('monthlyReportMsg', '⚠ ' + e.message, '#f87171');
  } finally {
    if (csvBtn) { csvBtn.disabled = false; csvBtn.style.opacity = '1'; csvBtn.innerHTML = '<span style="font-size:15px;">📊</span> Download CSV'; }
    if (pdfBtn) pdfBtn.disabled = false;
  }
}

/* ── Click outside the modal to close ─────────────────────────── */
document.addEventListener('click', function (e) {
  const dm = document.getElementById('dailyReportModal');
  const mm = document.getElementById('monthlyReportModal');
  if (dm && e.target === dm) dm.style.display = 'none';
  if (mm && e.target === mm) mm.style.display = 'none';
});

/* ── ESC key closes report modals ─────────────────────────────── */
document.addEventListener('keydown', function (e) {
  if (e.key !== 'Escape') return;
  const dm = document.getElementById('dailyReportModal');
  const mm = document.getElementById('monthlyReportModal');
  if (dm && dm.style.display === 'flex') dm.style.display = 'none';
  if (mm && mm.style.display === 'flex') mm.style.display = 'none';
});

/* ── Pre-fill inputs once page is ready ───────────────────────── */
document.addEventListener('DOMContentLoaded', function () {
  const di = document.getElementById('dailyReportDateInput');
  const mi = document.getElementById('monthlyReportMonthInput');
  if (di && !di.value) di.value = _phTodayISO();
  if (mi && !mi.value) mi.value = _phThisMonthISO();
});
