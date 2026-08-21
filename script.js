const $=(s,r=document)=>r.querySelector(s);
const $$=(s,r=document)=>[...r.querySelectorAll(s)];
const S=window.CFGShared;
const SOLO_KEY='cfgSoloLeaderboard';
const PRE_QUESTION_SECONDS=10,QUESTION_SECONDS=15,POINTS_PER_CORRECT=5;

let session=null,mode='solo',peer=null,hostConn=null,clockOffset=0,connectionReady=false,readySent=false,hasEverConnected=false,reconnectTimer=null,connectAttempt=0,lastRoomRevision=-1,manualRoomExit=false,lastHostSeenAt=0,connectionWatchTimer=null;
let lastRoomPacketHostNow=0,lastRoomPacketReceivedAt=0;
let roomData=null,players={},roomStatus='lobby',activeGrammar=S.DEFAULT_GRAMMAR,questions=[];
let challengeCount=20,currentIndex=0,currentQuestion=null,selectedGuess=null,submittedIndex=-1,loadedRoomQuestionIndex=-999;
let questionStartedAt=0,questionDeadline=0,countdownDeadline=0,score=0,correctCount=0,answeredCount=0,streak=0;
let grammarPassed=false,timerId=null,soloAdvanceTimer=null,flashTimer=null,completed=false,submissionWasTimeout=false;

function getSoloLeaderboard(){try{return JSON.parse(localStorage.getItem(SOLO_KEY)||'[]')}catch{return[]}}
function saveSoloLeaderboard(rows){const clean=rows.slice(0,40).map(({isCurrentRun,...r})=>r);localStorage.setItem(SOLO_KEY,JSON.stringify(clean))}
function toast(text){const t=$('#toast');if(!t)return;t.textContent=text;t.classList.add('show');clearTimeout(t._id);t._id=setTimeout(()=>t.classList.remove('show'),1900)}
function normalizedCode(v=''){return v.toUpperCase().replace(/[^A-Z2-9]/g,'').slice(0,6)}
function rankPlayers(rows){return Object.values(rows||{}).filter(p=>p&&p.name).sort((a,b)=>(b.score||0)-(a.score||0)||(b.correct||0)-(a.correct||0)||(a.responseTimeTotal||0)-(b.responseTimeTotal||0)||(a.joinedAt||0)-(b.joinedAt||0))}
function rankMark(i){return i<3?['🥇','🥈','🥉'][i]:String(i+1)}
function activePreQuestionSeconds(){return mode==='room'?Math.max(1,Math.min(60,Number(roomData?.settings?.preQuestionSeconds)||PRE_QUESTION_SECONDS)):PRE_QUESTION_SECONDS}
function activeQuestionSeconds(){return mode==='room'?Math.max(5,Math.min(120,Number(roomData?.settings?.seconds)||QUESTION_SECONDS)):QUESTION_SECONDS}

function renderHomeLeaderboard(){
  const box=$('#leaderboard');if(!box)return;const rows=getSoloLeaderboard().slice(0,5);
  box.innerHTML=rows.length?rows.map((r,i)=>`<div class="leaderboard-row"><span class="rank">${rankMark(i)}</span><span><b>${S.escapeHTML(r.name)}</b><small>${Number(r.answered||0)} items</small></span><span class="score">${Number(r.score||0)} pts</span></div>`).join(''):'<div class="leaderboard-row empty">No solo scores yet.<br><br>Finish a Practice Solo game to enter the leaderboard.</div>';
}
async function joinClassRoom(name,code){if(!S.peerServiceReady())throw new Error('The live classroom service did not load. Check your internet connection and refresh.');const pid=S.playerId();S.setPlayerSession({mode:'room',name,code,pid});location.href=`game.html?room=${encodeURIComponent(code)}`}
function setupHome(){
  if(!document.body.classList.contains('home-page'))return;renderHomeLeaderboard();const qs=new URLSearchParams(location.search),linkedCode=normalizedCode(qs.get('room')||'');if(linkedCode)$('#roomCode').value=linkedCode;
  const status=$('#liveStatus');if(status){status.textContent=S.peerServiceReady()?'● LIVE CLASSROOM READY — NO FIREBASE NEEDED':'○ Live classroom service unavailable';status.classList.toggle('ready',S.peerServiceReady())}
  $('#roomCode')?.addEventListener('input',e=>{e.target.value=normalizedCode(e.target.value)});
  $('#playerForm')?.addEventListener('submit',async e=>{e.preventDefault();const name=$('#playerName').value.trim(),code=normalizedCode($('#roomCode').value),err=$('#nameError');err.textContent='';if(!name){err.textContent='Please enter your name.';return}if(code.length!==6){err.textContent='Enter the 6-character game code from your instructor.';return}const btn=e.submitter||$('button[type="submit"]',e.currentTarget);if(btn)btn.disabled=true;try{await joinClassRoom(name,code)}catch(ex){err.textContent=ex.message;if(btn)btn.disabled=false}});
  const soloDialog=$('#soloDialog'),soloName=$('#soloPlayerName'),soloCount=$('#soloItemCount'),soloError=$('#soloSetupError');
  function setSoloCount(value){const count=Math.max(1,Math.min(20,Number(value)||10));if(soloCount)soloCount.value=count;$$('[data-solo-count]').forEach(b=>b.classList.toggle('active',Number(b.dataset.soloCount)===count));return count}
  $('#practiceBtn')?.addEventListener('click',()=>{if(soloName)soloName.value=$('#playerName').value.trim();setSoloCount(soloCount?.value||10);if(soloError)soloError.textContent='';soloDialog?.showModal();setTimeout(()=>soloName?.focus(),60)});
  $('#closeSoloDialog')?.addEventListener('click',()=>soloDialog?.close());
  $$('[data-solo-count]').forEach(b=>b.addEventListener('click',()=>setSoloCount(b.dataset.soloCount)));
  soloCount?.addEventListener('input',()=>{const value=Number(soloCount.value);$$('[data-solo-count]').forEach(b=>b.classList.toggle('active',Number(b.dataset.soloCount)===value))});soloCount?.addEventListener('change',()=>setSoloCount(soloCount.value));
  $('#startSoloBtn')?.addEventListener('click',()=>{const name=(soloName?.value||'').trim(),count=setSoloCount(soloCount?.value);if(!name){if(soloError)soloError.textContent='Please enter a name so your score can appear on the leaderboard.';soloName?.focus();return}if(soloError)soloError.textContent='';S.setPlayerSession({mode:'solo',name,pid:S.playerId(),challengeCount:count});soloDialog?.close();location.href='game.html'});
  soloDialog?.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target?.tagName!=='BUTTON'){e.preventDefault();$('#startSoloBtn')?.click()}});
  const d=$('#howDialog');$('#howBtn')?.addEventListener('click',()=>d.showModal());$('#closeHow')?.addEventListener('click',()=>d.close());$('#howPlay')?.addEventListener('click',()=>d.close());
}

function grammarInput(){return {nonTerminals:$('#nonTerminal')?.value,terminals:$('#terminal')?.value,productionText:$('#production')?.value,start:$('#startSymbol')?.value}}
function refreshPreview(){const p=$('#grammarPreview');if(!p)return;const parsed=S.parseGrammar(grammarInput());if(parsed.ok)p.textContent=S.grammarText(parsed.grammar);else p.textContent=`G = { N, T, P, S }\nN = { ${$('#nonTerminal').value.trim()||'...'} }\nT = { ${$('#terminal').value.trim()||'...'} }\nP = { ${$('#production').value.trim()||'...'} }\nS = { ${$('#startSymbol').value.trim()||'...'} }`}
function renderGrammarSummary(){
  const box=$('.grammar-summary');if(!box||!activeGrammar)return;box.innerHTML=`<div class="mini-title">{} GRAMMAR</div><p><b>G = {N, T, P, S}</b></p><p><b>N (Non Terminals)</b><span>{ ${S.escapeHTML(activeGrammar.nonTerminals.join(', '))} }</span></p><p><b>T (Terminals)</b><span>{ ${S.escapeHTML(activeGrammar.terminals.join(', '))} }</span></p><p><b>P (Productions)</b><span>${S.escapeHTML(activeGrammar.productionText)}</span></p><p><b>S (Start Symbol)</b><span>${S.escapeHTML(activeGrammar.start)}</span></p>`;
}
function applyGrammarToUI(grammar,locked=false){
  if(!grammar)return;activeGrammar=grammar;$('#nonTerminal').value=grammar.nonTerminals.join(',');$('#terminal').value=grammar.terminals.join(',');$('#production').value=grammar.productionText;$('#startSymbol').value=grammar.start;['nonTerminal','terminal','production','startSymbol'].forEach(id=>{$(`#${id}`).readOnly=locked});refreshPreview();renderGrammarSummary();
  if(locked){$('.view-title .accent-kicker').textContent='INSTRUCTOR GRAMMAR';$('.view-title p').textContent='This CFG was set by your instructor for the classroom game.';$('#saveGrammar').innerHTML='CONTINUE TO LOBBY <span>→</span>';}
}
function unlockNav(view){$(`.side-nav[data-view="${view}"]`)?.classList.remove('locked')}
function activeView(){return $('.game-view.active-view')?.id||''}
function switchView(view){
  const n=$(`.side-nav[data-view="${view}"]`);if(n?.classList.contains('locked')){toast('Complete the previous step first.');return}
  $$('.game-view').forEach(v=>v.classList.toggle('active-view',v.id===view));$$('.side-nav').forEach(b=>b.classList.toggle('active',b.dataset.view===view));
  if(view==='leaderboardView')renderAllLeaderboards();if(view==='treeView'){$('#timerDisplay').textContent='NO TIMER';if($('#timerBar'))$('#timerBar').style.width='0%';}
  else updateTimerNow();
}

async function validateGrammar(){
  const feedback=$('#grammarFeedback');
  if(mode==='room'&&roomData?.grammar){grammarPassed=true;activeGrammar=roomData.grammar;feedback.textContent='Instructor CFG loaded. You are ready for the live round.';feedback.className='inline-feedback success';unlockNav('stringsView');sendReady();switchView('stringsView');showLobbyWaiting();return}
  const parsed=S.parseGrammar(grammarInput());if(!parsed.ok){feedback.textContent=parsed.errors.join(' ');feedback.className='inline-feedback';S.sound('wrong');return}
  activeGrammar=parsed.grammar;questions=S.buildQuestions(activeGrammar,challengeCount,session?.pid||'solo');grammarPassed=true;feedback.textContent='Grammar verified. Your challenge is ready.';feedback.className='inline-feedback success';renderGrammarSummary();unlockNav('stringsView');S.sound('correct');toast('Valid CFG! Get ready for Question 1.');startSoloCountdown(0);
}
function sendReady(){if(mode==='room'&&!readySent&&connectionReady){readySent=true;sendToHost({type:'ready'})}}

function renderProgress(){const box=$('#sampleChips');if(!box)return;box.innerHTML=Array.from({length:challengeCount},(_,i)=>`<span class="sample-chip progress-chip ${i<answeredCount?'done':''} ${i===currentIndex?'active':''}">${i+1}</span>`).join('')}
function setControls(enabled){$$('.guess-btn').forEach(b=>b.disabled=!enabled);if($('#revealCheck'))$('#revealCheck').disabled=!enabled}
function resetQuestionUI(){selectedGuess=null;submittedIndex=-1;submissionWasTimeout=false;$$('.guess-btn').forEach(b=>b.classList.remove('selected'));$('#stringResult')?.classList.add('hidden');$('#stringResult')?.classList.remove('invalid','answer-wrong');$('#waitingQuestion')?.classList.add('hidden');setControls(false);renderProgress()}
function currentQuestionAt(index=currentIndex){return questions[index]||null}
function displayQuestion(){currentQuestion=currentQuestionAt();if(!currentQuestion)return;$('#challengeString').value=currentQuestion.value||'ε';$('#levelDisplay').textContent=`${Math.min(currentIndex+1,challengeCount)} / ${challengeCount}`;$('#questionSync').textContent=roomStatus==='active'?`ANSWER NOW • ${activeQuestionSeconds()}s`:'SYNCHRONIZED';renderProgress()}
function setWaiting(title,copy){const w=$('#waitingQuestion');if(!w)return;w.classList.remove('hidden');$('h3',w).textContent=title;$('p',w).textContent=copy}
function showLobbyWaiting(){const readySeconds=activePreQuestionSeconds();resetQuestionUI();$('#challengeString').value='WAITING';$('#questionSync').textContent='LOBBY';setWaiting('WAITING FOR INSTRUCTOR',`The instructor will start a ${readySeconds}-second countdown before Question 1.`);$('#timerDisplay').textContent=S.formatCountdown(readySeconds);if($('#timerBar'))$('#timerBar').style.width='100%'}
function showCountdownWaiting(){
  resetQuestionUI();currentQuestion=null;$('#levelDisplay').textContent=`${Math.min(currentIndex+1,challengeCount)} / ${challengeCount}`;$('#challengeString').value='QUESTION HIDDEN';$('#questionSync').textContent='GET READY';setWaiting(`QUESTION ${currentIndex+1} STARTS SOON`,`The question will appear when the ${activePreQuestionSeconds()}-second countdown reaches zero.`);
}
function showAnswerLocked(timedOut=false){setControls(false);$('#stringResult')?.classList.add('hidden');setWaiting(timedOut?'TIME IS UP':'ANSWER LOCKED',timedOut?'Waiting for the instructor to reveal the correct answer and leaderboard.':'Your answer was submitted. Your score and the live leaderboard update immediately while the round continues. The correct-answer explanation appears after the round ends.');$('#questionSync').textContent='LOCKED'}
function previewLeaderboardAfterSubmit(){
  if(mode!=='room'||roomStatus!=='active'||submissionWasTimeout)return;
  unlockNav('leaderboardView');
  const caption=$('#leaderboardCaption');
  if(caption)caption.textContent=`Answer submitted. The ${activeQuestionSeconds()}-second round timer is still running for the class. Current-question points are added when the timer reaches zero.`;
  renderAllLeaderboards();
  switchView('leaderboardView');
  toast('Answer locked — live leaderboard preview.');
}

function startSoloCountdown(index){
  clearTimeout(soloAdvanceTimer);currentIndex=index;roomStatus='countdown';countdownDeadline=Date.now()+PRE_QUESTION_SECONDS*1000;questionStartedAt=0;questionDeadline=0;resetQuestionUI();unlockNav('stringsView');switchView('stringsView');showCountdownWaiting();updateTimerNow();
}
function activateSoloQuestion(){if(roomStatus!=='countdown')return;roomStatus='active';resetQuestionUI();displayQuestion();questionStartedAt=Date.now();questionDeadline=questionStartedAt+QUESTION_SECONDS*1000;setControls(true);updateTimerNow()}
function nextSoloQuestion(){if(currentIndex+1<challengeCount)startSoloCountdown(currentIndex+1);else completeSolo()}
function handleGuess(e){if(submittedIndex===currentIndex||roomStatus!=='active')return;selectedGuess=e.currentTarget.dataset.guess;$$('.guess-btn').forEach(b=>b.classList.toggle('selected',b===e.currentTarget))}

function showAnswerResult(correct,timedOut,points,participated=true){
  const q=currentQuestion||currentQuestionAt(),result=$('#stringResult');if(!q||!result)return;const classification=q.valid?'VALID':'INVALID';$('#waitingQuestion')?.classList.add('hidden');result.classList.remove('hidden');result.classList.toggle('invalid',!q.valid);result.classList.toggle('answer-wrong',participated&&!correct);$('.result-icon',result).textContent=participated?(correct?'✓':'×'):'•';$('h2',result).textContent=`CORRECT ANSWER: ${classification}`;
  $('.classification-line',result).innerHTML=`The string <strong>"${S.escapeHTML(q.value||'ε')}"</strong> ${q.valid?'is':'is not'} generated by the CFG.`;
  $('#answerFeedback').textContent=!participated?'You joined after this round started, so no score was recorded.':correct?`Correct! +${points} points`:timedOut?`Time's up. +0 points`:'Incorrect. +0 points';
  const explanation=$('#answerExplanation');if(explanation)explanation.innerHTML=`<b>WHY THE ANSWER IS ${classification}:</b> ${S.escapeHTML(S.explainString(q.value,activeGrammar))}`;
  const lock=$('#answerLockNote');if(lock)lock.textContent=mode==='room'?'🏆 Round complete — review the leaderboard while waiting for the instructor to continue.':'Round complete.';
  $('#goTree').style.display=q.valid?'inline-flex':'none';$('#viewDerivationFromResult').style.display=q.valid?'inline-flex':'none';if(q.valid)unlockNav('treeView');$('#questionSync').textContent='ROUND REVIEW';
}

async function submitAnswer(timedOut=false){
  if(roomStatus!=='active'||submittedIndex===currentIndex)return;if(!timedOut&&!selectedGuess){toast('Choose VALID or INVALID first.');return}
  const now=Date.now(),q=currentQuestion,guessed=selectedGuess==='valid',correct=!timedOut&&guessed===q.valid,responseMs=Math.max(0,Math.min(activeQuestionSeconds()*1000,now-questionStartedAt));submissionWasTimeout=!!timedOut;submittedIndex=currentIndex;setControls(false);
  if(mode==='room'){
    showAnswerLocked(timedOut);sendToHost({type:'answer',index:currentIndex,guess:timedOut?'timeout':selectedGuess,responseMs});
    if(!timedOut)previewLeaderboardAfterSubmit();
    toast(timedOut?"Time's up. Answer locked.":'Answer submitted — leaderboard preview opened.');
  }else{
    const points=correct?POINTS_PER_CORRECT:0;answeredCount++;if(correct){correctCount++;score+=points;streak++}else streak=0;roomStatus='reveal';updateStats();showAnswerResult(correct,timedOut,points,true);S.sound(correct?'correct':'wrong');updateSoloRanking();showLeaderboardFlash();renderProgress();soloAdvanceTimer=setTimeout(nextSoloQuestion,6500);
  }
}
function updateStats(){if($('#scoreDisplay'))$('#scoreDisplay').textContent=score}
function syncCountdownOverlay(){
  const overlay=$('#countdownOverlay');
  if(!overlay)return;
  const showing=roomStatus==='countdown';
  if(!showing){overlay.classList.add('hidden');overlay.setAttribute('aria-hidden','true');document.body.classList.remove('countdown-open');return}
  const now=Date.now();
  const ms=Math.max(0,Number(countdownDeadline||0)-now);
  const sec=ms>0?Math.ceil(ms/1000):0;
  const round=Math.min(Number(currentIndex||0)+1,Number(challengeCount||20));
  const number=$('#countdownNumber'),label=$('#countdownRoundLabel'),copy=$('#countdownOverlayCopy');
  if(number)number.textContent=String(sec).padStart(2,'0');
  if(label)label.textContent=`QUESTION ${round}`;
  if(copy)copy.textContent=mode==='room'?`The instructor set a ${activePreQuestionSeconds()}-second ready countdown. The question will appear when it reaches zero.`:'The next question will appear when the countdown reaches zero.';
  overlay.classList.remove('hidden');
  overlay.setAttribute('aria-hidden','false');
  document.body.classList.add('countdown-open');
}
function updateTimerNow(){
  const display=$('#timerDisplay'),label=$('#timerLabel');if(!display)return;
  if(activeView()==='treeView'){if(label)label.textContent='♧ PARSE TREE';display.textContent='NO TIMER';if($('#timerBar'))$('#timerBar').style.width='0%';return}
  const now=Date.now();
  if(roomStatus==='countdown'){
    if(label)label.textContent='⏱ READY TIMER';
    const readySeconds=activePreQuestionSeconds(),ms=Math.max(0,countdownDeadline-now),sec=Math.ceil(ms/1000),pct=Math.max(0,Math.min(100,ms/(readySeconds*1000)*100));display.textContent=S.formatCountdown(sec);if($('#timerBar')){$('#timerBar').style.width=pct+'%';$('#timerBar').classList.toggle('danger',sec<=3)}syncCountdownOverlay();if(mode==='solo'&&ms<=0)activateSoloQuestion();return;
  }
  if(roomStatus==='active'){
    if(label)label.textContent='⏱ ANSWER TIMER';
    syncCountdownOverlay();
    const totalSeconds=activeQuestionSeconds(),ms=Math.max(0,questionDeadline-now),sec=Math.ceil(ms/1000),pct=Math.max(0,Math.min(100,ms/(totalSeconds*1000)*100));display.textContent=S.formatCountdown(sec);if($('#timerBar')){$('#timerBar').style.width=pct+'%';$('#timerBar').classList.toggle('danger',sec<=5)}/* HOST-ONLY TIMEOUT: participant devices never auto-submit timeout. */return;
  }
  if(roomStatus==='reveal'){if(label)label.textContent='✓ ROUND COMPLETE';syncCountdownOverlay();display.textContent='NO TIMER';if($('#timerBar'))$('#timerBar').style.width='0%';return}
  syncCountdownOverlay();
  if(label)label.textContent=roomStatus==='ended'?'✓ GAME ENDED':'⏱ READY TIMER';
  display.textContent=roomStatus==='ended'?'00:00':S.formatCountdown(activePreQuestionSeconds());if($('#timerBar'))$('#timerBar').style.width=roomStatus==='ended'?'0%':'100%';
}
function startTimerLoop(){clearInterval(timerId);timerId=setInterval(updateTimerNow,150)}

function updateSoloRanking(){
  const current={name:session.name,score,correct:correctCount,answered:answeredCount,total:challengeCount,responseTimeTotal:0,currentAnswerIndex:currentIndex,joinedAt:Date.now(),isCurrentRun:true};
  const saved=getSoloLeaderboard().slice(0,39);
  players={};
  saved.forEach((r,i)=>{players[`soloSaved${i}`]={...r,currentAnswerIndex:-1}});
  players[session.pid]=current;
  renderAllLeaderboards();
}
function isMe(p){return mode==='solo'?!!p?.isCurrentRun:p?.name===session?.name}
function leaderboardSlice(rows,limit){
  const top=rows.slice(0,limit).map((p,i)=>({p,rank:i}));
  if(mode==='solo'){const myRank=rows.findIndex(isMe);if(myRank>=limit&&myRank>=0){top.pop();top.push({p:rows[myRank],rank:myRank})}}
  return top;
}
function renderLiveRankingInto(box,limit=7){
  if(!box)return;const rows=rankPlayers(players),hasAnswers=rows.some(r=>(r.answered||0)>0),previewing=mode==='room'&&roomStatus==='active'&&submittedIndex===currentIndex&&!submissionWasTimeout;if(!rows.length||(!hasAnswers&&mode!=='solo'&&!previewing)){box.innerHTML='<div class="rank-placeholder">Ranking appears after Question 1.</div>';return}
  box.innerHTML=leaderboardSlice(rows,limit).map(({p,rank})=>`<div class="live-rank-row ${isMe(p)?'me':''}"><span>${rankMark(rank)}</span><b>${S.escapeHTML(p.name)}</b><strong>${p.score||0}</strong><small>${p.correct||0}✓</small></div>`).join('');
}
function renderAllLeaderboards(){
  renderLiveRankingInto($('#liveLeaderboard'),7);
  const rows=rankPlayers(players);
  if($('#answeredCount')){
    if(mode==='solo')$('#answeredCount').textContent=`${answeredCount}/${challengeCount} completed`;
    else{const answeredThis=rows.filter(p=>Number(p.currentAnswerIndex)===currentIndex).length;$('#answeredCount').textContent=`${answeredThis}/${roomData?.roundPlayerIds?.length||rows.length} answered`;}
  }
  const html=rows.length?leaderboardSlice(rows,10).map(({p,rank})=>{const total=Number(p.total||0)||Number(p.answered||0)||challengeCount;return `<div class="lb-row ${isMe(p)?'me':''}"><span class="rank">${rankMark(rank)}</span><span>${S.escapeHTML(p.name)}</span><span class="points">${p.score||0}</span><span class="level">${p.answered||0}/${total}</span></div>`}).join(''):'<div class="rank-placeholder">Waiting for players...</div>';
  if($('#gameLeaderboard'))$('#gameLeaderboard').innerHTML=html;if($('#completeLeaderboard'))$('#completeLeaderboard').innerHTML=html;
}
function showLeaderboardFlash(){const flash=$('#leaderboardFlash');if(!flash)return;renderLiveRankingInto($('#flashRanking'),5);flash.classList.remove('hidden');clearTimeout(flashTimer);flashTimer=setTimeout(()=>flash.classList.add('hidden'),4500)}

function noteRoomPacketTime(hostNow){const n=Number(hostNow);if(!Number.isFinite(n)||n<=0)return;lastRoomPacketHostNow=n;lastRoomPacketReceivedAt=Date.now()}
function hostTimestampToLocal(hostTimestamp,fallback=Date.now()){const t=Number(hostTimestamp);if(!Number.isFinite(t)||t<=0)return fallback;if(mode==='room'&&lastRoomPacketHostNow&&lastRoomPacketReceivedAt)return lastRoomPacketReceivedAt+(t-lastRoomPacketHostNow);return t}

function prepareRoomCountdown(){const caption=$('#leaderboardCaption');if(caption)caption.textContent='Scores update live as participants submit answers.';currentIndex=Number(roomData.currentIndex||0);countdownDeadline=hostTimestampToLocal(roomData.countdownDeadline,Date.now()+activePreQuestionSeconds()*1000);loadedRoomQuestionIndex=-999;if(activeView()==='treeView')switchView('stringsView');showCountdownWaiting();updateTimerNow()}
function loadRoomQuestion(force=false){
  if(!roomData)return;const nextIndex=Number(roomData.currentIndex||0);if(!force&&loadedRoomQuestionIndex===nextIndex&&currentQuestion)return;loadedRoomQuestionIndex=nextIndex;currentIndex=nextIndex;currentQuestion=questions[currentIndex]||null;questionStartedAt=hostTimestampToLocal(roomData.questionStartedAt,Date.now());questionDeadline=hostTimestampToLocal(roomData.questionDeadline,questionStartedAt+activeQuestionSeconds()*1000);resetQuestionUI();displayQuestion();syncCountdownOverlay();
  const me=players[session.pid];if(me&&Number(me.currentAnswerIndex)===currentIndex){submittedIndex=currentIndex;submissionWasTimeout=!!me.lastTimedOut;showAnswerLocked(submissionWasTimeout);if(!submissionWasTimeout&&roomStatus==='active')previewLeaderboardAfterSubmit()}else setControls(roomStatus==='active');
}
function revealRoomRound(){
  const caption=$('#leaderboardCaption');if(caption)caption.textContent='Scores update live as participants submit answers.';
  loadRoomQuestion(true);setControls(false);const me=players[session.pid],participated=Array.isArray(roomData.roundPlayerIds)&&roomData.roundPlayerIds.includes(session.pid);if(participated&&me&&Number(me.currentAnswerIndex)===currentIndex)showAnswerResult(!!me.lastCorrect,!!me.lastTimedOut,Number(me.lastPoints)||0,true);else showAnswerResult(false,false,0,false);renderAllLeaderboards();showLeaderboardFlash();
}
function handleRoomState(data){
  roomData=data||{};roomStatus=roomData.status||'lobby';challengeCount=Math.min(20,Number(roomData.settings?.challengeCount||20));questions=Array.isArray(roomData.questions)?roomData.questions:[];if(roomData.grammar){applyGrammarToUI(roomData.grammar,true);grammarPassed=true;unlockNav('stringsView');sendReady()}
  if(roomStatus==='lobby'){countdownDeadline=0;questionDeadline=0;$('#readyPanel')?.classList.remove('hidden');const readySeconds=activePreQuestionSeconds();const readyText=$('#readyPanel p');if(readyText)readyText.textContent=`Waiting for the instructor to start. A ${readySeconds}-second ready countdown appears before every ${activeQuestionSeconds()}-second question.`;$('#timerDisplay').textContent=S.formatCountdown(readySeconds);return}
  if(roomStatus==='countdown'){
    unlockNav('stringsView');
    if(activeView()!=='stringsView')switchView('stringsView');
    prepareRoomCountdown();
  }
  else if(roomStatus==='active'){
    unlockNav('stringsView');
    const nextIndex=Number(roomData.currentIndex||0),isNewQuestion=loadedRoomQuestionIndex!==nextIndex||!currentQuestion;
    questionStartedAt=hostTimestampToLocal(roomData.questionStartedAt,Date.now());
    questionDeadline=hostTimestampToLocal(roomData.questionDeadline,questionStartedAt+activeQuestionSeconds()*1000);
    if(isNewQuestion){
      if(activeView()!=='stringsView')switchView('stringsView');
      loadRoomQuestion(false);
      $('#waitingQuestion')?.classList.add('hidden');
    }else{
      const me=players[session.pid],locallySubmitted=submittedIndex===nextIndex,serverAccepted=me&&Number(me.currentAnswerIndex)===nextIndex,alreadyAnswered=locallySubmitted||serverAccepted;
      if(alreadyAnswered){
        submittedIndex=nextIndex;if(serverAccepted)submissionWasTimeout=!!me.lastTimedOut;setControls(false);
        if(!submissionWasTimeout){unlockNav('leaderboardView');if(activeView()!=='leaderboardView')previewLeaderboardAfterSubmit();}
      }else{
        submittedIndex=-1;submissionWasTimeout=false;
        if(activeView()!=='stringsView')switchView('stringsView');
        displayQuestion();setControls(true);$('#waitingQuestion')?.classList.add('hidden');$('#questionSync').textContent='ANSWER NOW';
      }
    }
    updateTimerNow();
  }
  else if(roomStatus==='reveal'){unlockNav('stringsView');if(activeView()!=='treeView')switchView('stringsView');revealRoomRound()}
  else if(roomStatus==='ended')completeRoom();renderProgress();
}

function networkNow(){return Date.now()+clockOffset}
function sendToHost(payload){try{if(hostConn?.open)hostConn.send(payload)}catch{}}
function applyPlayers(nextPlayers){players=nextPlayers||{};const me=players[session.pid];if(me){score=me.score||0;correctCount=me.correct||0;answeredCount=me.answered||0;streak=me.streak||0;updateStats()}renderAllLeaderboards()}
function syncClock(hostTime,clientSentAt){if(!Number.isFinite(Number(hostTime)))return;if(clientSentAt){const now=Date.now(),rtt=Math.max(0,now-Number(clientSentAt));clockOffset=Number(hostTime)+rtt/2-now}else clockOffset=Number(hostTime)-Date.now()}
function handleHostMessage(msg){
  if(!msg||typeof msg!=='object')return;
  lastHostSeenAt=Date.now();
  if(msg.type==='pong'){syncClock(msg.hostNow,msg.clientSentAt);return}
  if(msg.type==='reject'){
    toast(msg.message||'Could not join this room.');setControls(false);$('#liveModeText').textContent=msg.message||'Room unavailable.';return
  }
  if(msg.type==='welcome'){
    connectionReady=true;hasEverConnected=true;connectAttempt=0;readySent=false;noteRoomPacketTime(msg.hostNow);syncClock(msg.hostNow);lastRoomRevision=Math.max(lastRoomRevision,Number(msg.revision)||0);applyPlayers(msg.players);handleRoomState(msg.room);sendReady();$('#liveModeText').textContent='● SYNCHRONIZED WITH INSTRUCTOR';toast(`Connected to room ${session.code}.`);return
  }
  if(msg.type==='roomState'){
    connectionReady=true;hasEverConnected=true;noteRoomPacketTime(msg.hostNow);syncClock(msg.hostNow);const rev=Number(msg.revision)||0;
    // Heartbeats may repeat the same revision, but still refresh deadlines and players so every device stays synchronized.
    if(rev>=lastRoomRevision||msg.heartbeat){lastRoomRevision=Math.max(lastRoomRevision,rev);applyPlayers(msg.players);handleRoomState(msg.room)}
    return
  }
  if(msg.type==='players'){syncClock(msg.hostNow);applyPlayers(msg.players);return}
  if(msg.type==='answerAck'){syncClock(msg.hostNow);if(Number(msg.index)===currentIndex&&submittedIndex===currentIndex&&roomStatus==='active'){showAnswerLocked(submissionWasTimeout);if(!submissionWasTimeout)previewLeaderboardAfterSubmit()}}
}
function setRoomConnectionText(text){const el=$('#liveModeText');if(el)el.textContent=text}
function scheduleRoomReconnect(delay=1400){
  if(manualRoomExit||roomStatus==='ended'||reconnectTimer)return;
  connectionReady=false;setControls(false);setRoomConnectionText('Reconnecting to instructor room…');
  reconnectTimer=setTimeout(()=>{reconnectTimer=null;connectToInstructor()},delay);
}
function bindHostConnection(conn){
  hostConn=conn;
  conn.on('open',()=>{
    connectionReady=true;hasEverConnected=true;connectAttempt=0;readySent=false;lastHostSeenAt=Date.now();
    sendToHost({type:'join',pid:session.pid,name:session.name,code:session.code});
    const sent=Date.now();sendToHost({type:'ping',clientSentAt:sent});
    setRoomConnectionText('Connected — synchronizing with instructor…');
  });
  conn.on('data',handleHostMessage);
  conn.on('close',()=>{
    if(hostConn!==conn)return;connectionReady=false;setControls(false);
    if(roomStatus!=='ended'){toast('Connection interrupted. Rejoining the same room…');scheduleRoomReconnect(900)}
  });
  conn.on('error',()=>{
    if(hostConn!==conn)return;connectionReady=false;if(roomStatus!=='ended')scheduleRoomReconnect(1200)
  });
}
function connectToInstructor(){
  if(manualRoomExit||roomStatus==='ended'||!peer||peer.destroyed)return;
  if(!peer.open){scheduleRoomReconnect(900);return}
  connectAttempt++;
  try{
    if(hostConn){try{hostConn.close()}catch{}hostConn=null}
    const conn=peer.connect(S.hostPeerId(session.code),{reliable:true,serialization:'json',metadata:{type:'join',pid:session.pid,name:session.name,code:session.code}});
    bindHostConnection(conn);
    const attemptAt=connectAttempt;
    setTimeout(()=>{
      if(manualRoomExit||roomStatus==='ended'||connectionReady||attemptAt!==connectAttempt)return;
      // Do not declare the room missing from a transient signaling failure. Keep retrying so Start Game remains synchronized.
      setRoomConnectionText(hasEverConnected?'Reconnecting to instructor room…':'Looking for instructor room…');
      scheduleRoomReconnect(hasEverConnected?1200:1800);
    },5500);
  }catch{scheduleRoomReconnect(1400)}
}
function startRoomConnectionWatch(){
  clearInterval(connectionWatchTimer);
  connectionWatchTimer=setInterval(()=>{
    if(mode!=='room'||manualRoomExit||roomStatus==='ended')return;
    if(connectionReady&&lastHostSeenAt&&Date.now()-lastHostSeenAt>6500){
      connectionReady=false;setControls(false);setRoomConnectionText('Sync lost — reconnecting to instructor…');
      try{hostConn?.close()}catch{}
      scheduleRoomReconnect(300);
    }
  },1800);
}
function attachRoom(){
  if(!S.peerServiceReady()){toast('Live classroom service unavailable. Check your internet connection.');return}
  $('#roomBadge').textContent=`ROOM ${session.code}`;$('#roomBadge').classList.remove('hidden');$('#liveModeNotice').classList.remove('hidden');setRoomConnectionText('Connecting to instructor…');
  manualRoomExit=false;startRoomConnectionWatch();
  peer=new Peer(undefined,{debug:0});
  peer.on('open',()=>connectToInstructor());
  peer.on('disconnected',()=>{
    connectionReady=false;setRoomConnectionText('Reconnecting to live service…');
    try{peer.reconnect()}catch{scheduleRoomReconnect(1200)}
  });
  peer.on('error',err=>{
    // peer-unavailable can be temporary while the host is reconnecting; retry instead of showing a false "room not found" state.
    if(err?.type==='peer-unavailable'){
      setRoomConnectionText(hasEverConnected?'Instructor room reconnecting…':'Looking for instructor room…');
      scheduleRoomReconnect(hasEverConnected?1000:1800);return
    }
    setRoomConnectionText('Live connection interrupted — retrying…');scheduleRoomReconnect(1600)
  });
  peer.on('close',()=>{connectionReady=false;if(roomStatus!=='ended')setRoomConnectionText('Live connection closed. Refresh to rejoin.')});
}

function lastValidString(){if(currentQuestion?.valid)return currentQuestion.value;for(let i=currentIndex-1;i>=0;i--)if(questions[i]?.valid)return questions[i].value;return ''}
function treeMetrics(node,depth=0,meta={maxDepth:0}){meta.maxDepth=Math.max(meta.maxDepth,depth);if(!node.children?.length){node._width=1;return meta}let sum=0;for(const c of node.children){treeMetrics(c,depth+1,meta);sum+=c._width||1}node._width=Math.max(1,sum);return meta}
function renderTreeForString(str){
  const svg=$('#treeSvg');if(!svg)return;svg.innerHTML='';$('#treeStringLabel').textContent=str||'ε';const parsed=S.parseString(activeGrammar,str);if(!parsed.valid||!parsed.tree){svg.innerHTML='<text x="550" y="280" text-anchor="middle" fill="#dfffc8" font-size="28">No parse tree: this string is invalid.</text>';$('#derivationSteps').innerHTML='<li>No valid derivation exists for this string.</li>';return}
  const tree=parsed.tree,meta=treeMetrics(tree),W=1100,H=560,padX=65,padY=50,total=tree._width||1,levelGap=(H-padY*2)/Math.max(1,meta.maxDepth),nodes=[],edges=[];
  function place(node,left,depth,parent=null){const width=node._width||1,x=padX+((left+width/2)/total)*(W-padX*2),y=padY+depth*levelGap;const placed={node,x,y};nodes.push(placed);if(parent)edges.push([parent,placed]);let cursor=left;for(const child of node.children||[]){place(child,cursor,depth+1,placed);cursor+=child._width||1}}
  place(tree,0,0,null);const R=24;
  edges.forEach(([a,b],i)=>{const line=document.createElementNS('http://www.w3.org/2000/svg','line');line.setAttribute('x1',a.x);line.setAttribute('y1',a.y+R);line.setAttribute('x2',b.x);line.setAttribute('y2',b.y-R);line.setAttribute('class','tree-line');line.style.animationDelay=`${i*35}ms`;svg.appendChild(line)});
  nodes.forEach((item,i)=>{const label=item.node.label,g=document.createElementNS('http://www.w3.org/2000/svg','g');g.setAttribute('class',`tree-node ${item.node.terminal?'terminal':'nonterminal'}`);g.setAttribute('transform',`translate(${item.x} ${item.y})`);g.style.animationDelay=`${50+i*35}ms`;const c=document.createElementNS('http://www.w3.org/2000/svg','circle');c.setAttribute('r',R);const t=document.createElementNS('http://www.w3.org/2000/svg','text');t.setAttribute('x','0');t.setAttribute('y','1');if(String(label).length>2)t.setAttribute('style','font-size:13px');t.textContent=label;g.append(c,t);svg.appendChild(g)});
  const steps=S.derivationFromTree(tree,activeGrammar);$('#derivationSteps').innerHTML=steps.map((x,i)=>`<li style="animation-delay:${i*55}ms">${S.escapeHTML(x||'ε')}</li>`).join('');
}
function goTree(){if(!currentQuestion?.valid||roomStatus!=='reveal'){toast('Parse tree is available for a valid string after the answer is revealed.');return}clearTimeout(soloAdvanceTimer);const str=currentQuestion.value;unlockNav('treeView');switchView('treeView');renderTreeForString(str)}
function exitTree(){switchView('stringsView');if(mode==='solo'&&roomStatus==='reveal'){clearTimeout(soloAdvanceTimer);soloAdvanceTimer=setTimeout(nextSoloQuestion,1800)}}

function completeSolo(){if(completed)return;completed=true;roomStatus='ended';clearTimeout(soloAdvanceTimer);const rows=getSoloLeaderboard();const entry={name:session.name,score,correct:correctCount,answered:challengeCount,total:challengeCount,at:Date.now(),isCurrentRun:true};rows.push(entry);rows.sort((a,b)=>(b.score||0)-(a.score||0)||(b.correct||0)-(a.correct||0)||(a.at||0)-(b.at||0));saveSoloLeaderboard(rows);players=Object.fromEntries(rows.slice(0,40).map((r,i)=>['s'+i,r]));fillComplete();switchView('completeView')}
function completeRoom(){if(completed)return;completed=true;roomStatus='ended';const me=players[session.pid]||{};score=me.score||score;correctCount=me.correct||correctCount;answeredCount=me.answered||answeredCount;fillComplete();unlockNav('leaderboardView');switchView('completeView')}
function fillComplete(){$('#completeName').textContent=session.name;$('#finalScore').textContent=score;$('#finalAccuracy').textContent=`${Math.round((correctCount/Math.max(1,answeredCount||challengeCount))*100)}%`;$('#finalCorrect').textContent=`${correctCount}/${challengeCount}`;$('#completeCount').textContent=`${answeredCount}/${challengeCount}`;renderAllLeaderboards()}
function exportTree(){const svg=$('#treeSvg');if(!svg)return;const clone=svg.cloneNode(true);clone.setAttribute('xmlns','http://www.w3.org/2000/svg');const blob=new Blob([new XMLSerializer().serializeToString(clone)],{type:'image/svg+xml'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`cfg-parse-tree-${$('#treeStringLabel').textContent}.svg`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),500)}
function toggleSound(){const muted=localStorage.getItem('cfgSoundMuted')==='1';localStorage.setItem('cfgSoundMuted',muted?'0':'1');$('#soundToggle').textContent=muted?'🔊':'🔇';toast(muted?'Sound effects on':'Sound effects muted')}

function setupGame(){
  if(!document.body.classList.contains('game-page'))return;session=S.getPlayerSession()||{mode:'solo',name:'Player',pid:S.playerId(),challengeCount:20};mode=session.mode||'solo';challengeCount=mode==='solo'?Math.max(1,Math.min(20,Number(session.challengeCount)||20)):20;activeGrammar=S.DEFAULT_GRAMMAR;questions=S.buildQuestions(activeGrammar,challengeCount,'default');
  if(mode==='room'&&!S.peerServiceReady()){toast('Live classroom service did not load. Check your internet connection.');setTimeout(()=>location.href='index.html',2400);return}
  if($('#levelDisplay'))$('#levelDisplay').textContent=`1 / ${challengeCount}`;
  if(mode==='solo'){if($('#sideLeaderboardTitle'))$('#sideLeaderboardTitle').textContent='🏆 SOLO LEADERBOARD';if($('#leaderboardModeHint'))$('#leaderboardModeHint').textContent='Saved solo scores';if($('#leaderboardCaption'))$('#leaderboardCaption').textContent='Your current solo score is ranked with previous practice results saved on this device.'}
  refreshPreview();renderGrammarSummary();renderProgress();startTimerLoop();if(mode==='room'){attachRoom();document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!manualRoomExit&&roomStatus!=='ended'&&!connectionReady)scheduleRoomReconnect(100)})}else updateSoloRanking();
  ['nonTerminal','terminal','production','startSymbol'].forEach(id=>$(`#${id}`)?.addEventListener('input',refreshPreview));$('#saveGrammar')?.addEventListener('click',validateGrammar);$$('.side-nav').forEach(b=>b.addEventListener('click',()=>switchView(b.dataset.view)));$$('.guess-btn').forEach(b=>b.addEventListener('click',handleGuess));$('#revealCheck')?.addEventListener('click',()=>submitAnswer(false));$('#goTree')?.addEventListener('click',goTree);$('#viewDerivationFromResult')?.addEventListener('click',goTree);$('#backToStrings')?.addEventListener('click',exitTree);$('#treeBackBtn')?.addEventListener('click',exitTree);$('#openLeaderboardAfter')?.addEventListener('click',()=>switchView('leaderboardView'));$('#exportTree')?.addEventListener('click',exportTree);$('#soundToggle')?.addEventListener('click',toggleSound);$('#soundToggle').textContent=localStorage.getItem('cfgSoundMuted')==='1'?'🔇':'🔊';
  const home=()=>{manualRoomExit=true;clearTimeout(reconnectTimer);clearInterval(connectionWatchTimer);try{hostConn?.close()}catch{}try{peer?.destroy()}catch{}location.href='index.html'};$('#sideHome')?.addEventListener('click',home);$('#backHome')?.addEventListener('click',home);$('#homeBtn')?.addEventListener('click',home);const d=$('#howDialog');$('#openHow')?.addEventListener('click',()=>d.showModal());$('#closeHow')?.addEventListener('click',()=>d.close());$('#howPlay')?.addEventListener('click',()=>d.close());
}
document.addEventListener('DOMContentLoaded',()=>{setupHome();setupGame()});
