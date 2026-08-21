const $=(s,r=document)=>r.querySelector(s);
const S=window.CFGShared;
const HOST_SNAPSHOT_KEY='cfgQuestPeerHostSnapshot';
const DEFAULT_PRE_QUESTION_SECONDS=10, DEFAULT_QUESTION_SECONDS=15, DEFAULT_POINTS_PER_CORRECT=5;
let peer=null,roomCode='',room={},players={},challengeCount=20,tickId=null,transitionBusy=false,hostSelectedGuess=null,lastHeartbeatAt=0;
const connections=new Map(),connPlayers=new Map();
const HOST_PLAYER_ID='__CFG_QUEST_INSTRUCTOR__';

function toast(t){const e=$('#toast');if(!e)return;e.textContent=t;e.classList.add('show');clearTimeout(e._id);e._id=setTimeout(()=>e.classList.remove('show'),1900)}
function mark(i){return i<3?['🥇','🥈','🥉'][i]:String(i+1)}
function rankPlayers(){return Object.values(players||{}).filter(p=>p&&p.name).sort((a,b)=>(b.score||0)-(a.score||0)||(b.correct||0)-(a.correct||0)||(a.responseTimeTotal||0)-(b.responseTimeTotal||0)||(a.joinedAt||0)-(b.joinedAt||0))}
function currentQuestion(){const idx=Number(room.currentIndex??-1);return idx>=0?room.questions?.[idx]||null:null}
function shareURL(code){const base=location.href.replace(/host\.html.*$/,'index.html');return `${base}?room=${encodeURIComponent(code)}`}
function isShareableWebURL(){return location.protocol==='http:'||location.protocol==='https:'}
function hostNow(){return Date.now()}
function roomPreQuestionSeconds(){return Math.max(1,Math.min(60,Number(room.settings?.preQuestionSeconds)||DEFAULT_PRE_QUESTION_SECONDS))}
function roomQuestionSeconds(){return Math.max(5,Math.min(120,Number(room.settings?.seconds)||DEFAULT_QUESTION_SECONDS))}
function roomPoints(){return Math.max(1,Math.min(100,Number(room.settings?.points)||DEFAULT_POINTS_PER_CORRECT))}
function roomMaxPlayers(){return Math.max(1,Math.min(40,Number(room.settings?.maxPlayers)||40))}
function hostIsPlaying(){return !!room.settings?.hostPlays&&!!players[HOST_PLAYER_ID]}
function studentPlayerCount(){return Object.entries(players).filter(([id,p])=>id!==HOST_PLAYER_ID&&p&&p.name).length}
function hostPlayer(){return players[HOST_PLAYER_ID]||null}
function safeSend(conn,payload){try{if(conn?.open)conn.send(payload)}catch{}}
function broadcast(payload){for(const conn of connections.values())safeSend(conn,payload)}
function publicPlayers(){return Object.fromEntries(Object.entries(players).map(([id,p])=>{const {pendingGuess,pendingResponseMs,...safe}=p;return [id,safe]}))}
function roomPacket(){return {type:'roomState',room,players:publicPlayers(),hostNow:hostNow(),revision:Number(room.revision)||0}}
function touchRoom(){room.revision=(Number(room.revision)||0)+1}
function broadcastRoom(){touchRoom();broadcast(roomPacket());saveSnapshot()}
function broadcastPlayers(){broadcast({type:'players',players:publicPlayers(),hostNow:hostNow()});saveSnapshot();renderPlayers()}
function saveSnapshot(){try{localStorage.setItem(HOST_SNAPSHOT_KEY,JSON.stringify({roomCode,room,players}))}catch{}}
function clearSnapshot(){localStorage.removeItem(HOST_SNAPSHOT_KEY)}
function normalizeName(v){return String(v||'Player').replace(/[<>]/g,'').trim().slice(0,24)||'Player'}
function roundIds(){return Array.isArray(room.roundPlayerIds)?room.roundPlayerIds:[]}
function answeredRoundCount(){const idx=Number(room.currentIndex);return roundIds().filter(pid=>Number(players[pid]?.currentAnswerIndex)===idx).length}
function allRoundPlayersAnswered(){const ids=roundIds();return ids.length>0&&ids.every(pid=>Number(players[pid]?.currentAnswerIndex)===Number(room.currentIndex))}

function stateLabel(){return ({lobby:'LOBBY',countdown:'GET READY',active:'ANSWERING',reveal:'REVIEW',ended:'ENDED'})[room.status]||String(room.status||'LOBBY').toUpperCase()}
function renderRoom(){
  $('#hostStateChip').textContent=stateLabel();
  $('#startGame').textContent=room.status==='lobby'?'START GAME':room.status==='ended'?'ENDED':'GAME LIVE';
  $('#startGame').disabled=room.status!=='lobby';
  const canNext=room.status==='reveal';$('#nextQuestion').disabled=!canNext;
  $('#nextQuestion').textContent=room.status==='reveal'?(Number(room.currentIndex)+1>=challengeCount?'SHOW FINAL RESULTS':`NEXT QUESTION • ${roomPreQuestionSeconds()}s COUNTDOWN`):'NEXT QUESTION';
  const q=currentQuestion(),explain=$('#hostAnswerExplanation');
  if(q){
    $('#hostQuestionNumber').textContent=`QUESTION ${Number(room.currentIndex)+1} OF ${challengeCount}`;
    const showing=room.status==='reveal'||room.status==='ended';
    $('#hostQuestionString').textContent=room.status==='countdown'?'GET READY…':(q.value||'ε');
    $('#hostAnswerKey').textContent=showing?`Correct answer: ${q.valid?'VALID':'INVALID'} • ${roomPoints()} pts`:'Answer hidden until the round ends.';
    if(explain){explain.textContent=showing?S.explainString(q.value,room.grammar):'';explain.classList.toggle('hidden',!showing)}
  }else{
    $('#hostQuestionNumber').textContent='Waiting to start';$('#hostQuestionString').textContent='—';$('#hostAnswerKey').textContent='Answer appears after the round.';explain?.classList.add('hidden');
  }
  renderPlayers();
  renderHostPlayControls();
}

function renderPlayers(){
  const rows=rankPlayers(),idx=Number(room.currentIndex??-1),roundSet=new Set(roundIds());
  $('#playerTotal').textContent=`${studentPlayerCount()}/${roomMaxPlayers()}`;
  const ready=Object.entries(players).filter(([id,p])=>id!==HOST_PLAYER_ID&&p?.ready&&p?.connected!==false).length;$('#hostReady').textContent=`${ready} ready`;
  const answered=idx>=0?answeredRoundCount():0,total=room.status==='active'||room.status==='reveal'?roundIds().length:rows.length;$('#hostAnswered').textContent=`${answered} / ${total} answered`;
  $('#hostRoster').innerHTML=rows.length?rows.map(p=>{
    const pid=Object.keys(players).find(id=>players[id]===p),inRound=roundSet.has(pid),answeredNow=Number(p.currentAnswerIndex)===idx;
    const status=p.isHost?(room.status==='active'&&inRound?(answeredNow?'HOST • ANSWERED':'HOST • PLAYING'):'HOST'):p.connected===false?'OFFLINE':room.status==='active'&&inRound?(answeredNow?'ANSWERED':'ANSWERING'):p.ready?'READY':'JOINED';
    return `<div class="roster-row ${p.isHost?'host-player-row':''}"><span class="presence ${p.connected===false?'offline':''}"></span><b>${S.escapeHTML(p.name)}${p.isHost?' <em class="host-badge">INSTRUCTOR</em>':''}</b><small>${status}</small></div>`;
  }).join(''):'<div class="rank-placeholder">Waiting for students...</div>';
  const hasCompleted=rows.some(p=>(p.answered||0)>0);
  $('#hostLeaderboard').innerHTML=hasCompleted?rows.slice(0,12).map((p,i)=>{const avg=p.answered?((p.responseTimeTotal||0)/p.answered/1000).toFixed(1)+'s':'—';return `<div class="host-rank-row"><span>${mark(i)}</span><b>${S.escapeHTML(p.name)}</b><strong>${p.score||0}</strong><em>${p.correct||0}</em><small>${avg}</small></div>`}).join(''):'<div class="rank-placeholder">Leaderboard appears after Question 1.</div>';
  $('#topScore').textContent=rows[0]?.score||0;$('#topPlayer').textContent=rows[0]?.name||'—';
  const accuracyRows=rows.filter(p=>p.answered).sort((a,b)=>(b.correct/b.answered)-(a.correct/a.answered)||(b.answered-a.answered));
  if(accuracyRows[0]){$('#bestAccuracy').textContent=Math.round((accuracyRows[0].correct/accuracyRows[0].answered)*100)+'%';$('#accuracyPlayer').textContent=accuracyRows[0].name}else{$('#bestAccuracy').textContent='0%';$('#accuracyPlayer').textContent='—'}
  const speedRows=rows.filter(p=>p.answered).sort((a,b)=>(a.responseTimeTotal/a.answered)-(b.responseTimeTotal/b.answered));
  if(speedRows[0]){$('#fastestAvg').textContent=((speedRows[0].responseTimeTotal/speedRows[0].answered)/1000).toFixed(1)+'s';$('#fastestPlayer').textContent=speedRows[0].name}else{$('#fastestAvg').textContent='—';$('#fastestPlayer').textContent='—'}
}

function renderHostPlayControls(){
  const box=$('#hostPlayControls'),p=hostPlayer();if(!box)return;
  const enabled=hostIsPlaying();box.classList.toggle('hidden',!enabled);if(!enabled)return;
  const idx=Number(room.currentIndex??-1),inRound=roundIds().includes(HOST_PLAYER_ID),answered=Number(p.currentAnswerIndex)===idx;
  $('#hostPlayerScore').textContent=`${p.score||0} PTS`;
  const active=room.status==='active'&&inRound&&!answered;
  document.querySelectorAll('[data-host-guess]').forEach(b=>{b.disabled=!active;b.classList.toggle('selected',active&&b.dataset.hostGuess===hostSelectedGuess)});
  const submit=$('#hostSubmitAnswer');submit.disabled=!active||!hostSelectedGuess;
  const status=$('#hostPlayStatus');
  if(room.status==='countdown')status.textContent=`Get ready — Question ${Number(room.currentIndex)+1} starts after the countdown.`;
  else if(room.status==='active'&&answered)status.textContent='Answer locked. Waiting for the round to finish.';
  else if(active)status.textContent=`You have ${roomQuestionSeconds()} seconds, just like the students.`;
  else if(room.status==='reveal'){const pts=Number(p.lastPoints)||0;status.textContent=p.lastTimedOut?`Time's up. +0 points`:p.lastCorrect?`Correct! +${pts} points.`:'Incorrect. +0 points.';}
  else if(room.status==='ended')status.textContent='Game ended. Your instructor score is included in the leaderboard.';
  else status.textContent='You will answer the same questions as your students.';
}
function chooseHostGuess(guess){
  const p=hostPlayer(),idx=Number(room.currentIndex);if(!p||room.status!=='active'||!roundIds().includes(HOST_PLAYER_ID)||Number(p.currentAnswerIndex)===idx)return;
  hostSelectedGuess=guess==='invalid'?'invalid':'valid';renderHostPlayControls();
}
function submitHostAnswer(){
  const p=hostPlayer(),idx=Number(room.currentIndex);if(!p||room.status!=='active'||!hostSelectedGuess||!roundIds().includes(HOST_PLAYER_ID)||Number(p.currentAnswerIndex)===idx)return;
  const limitMs=roomQuestionSeconds()*1000,responseMs=Math.max(0,Math.min(limitMs,hostNow()-Number(room.questionStartedAt||hostNow())));
  const guess=hostSelectedGuess;
  p.currentAnswerIndex=idx;p.pendingGuess=guess;p.pendingResponseMs=responseMs;p.lastAnsweredAt=hostNow();hostSelectedGuess=null;
  scoreAnswerImmediately(p,idx,guess,responseMs);
  broadcastPlayers();renderRoom();toast('Instructor answer submitted. Live scores updated immediately.');
}
function scoreAnswerImmediately(p,idx,guess,responseMs){
  if(!p||Number(p.scoredAnswerIndex)===idx)return;
  const q=room.questions?.[idx];if(!q)return;
  const timedOut=guess==='timeout';
  const correct=!timedOut&&((guess==='valid')===q.valid);
  const points=correct?roomPoints():0;
  p.scoredAnswerIndex=idx;
  p.answered=(p.answered||0)+1;
  p.correct=(p.correct||0)+(correct?1:0);
  p.score=(p.score||0)+points;
  p.streak=correct?(p.streak||0)+1:0;
  p.bestStreak=Math.max(p.bestStreak||0,p.streak);
  p.responseTimeTotal=(p.responseTimeTotal||0)+responseMs;
}
function resetPlayerForNewRoom(p){return {name:p.name||'Player',score:0,correct:0,answered:0,streak:0,bestStreak:0,responseTimeTotal:0,currentAnswerIndex:-1,scoredAnswerIndex:-1,ready:false,connected:true,joinedAt:p.joinedAt||hostNow(),pendingGuess:null,pendingResponseMs:0}}
function registerJoinedPlayer(conn,data={},sendWelcome=false){
  const code=String(data.code||'').toUpperCase();
  if(code!==roomCode){if(sendWelcome)safeSend(conn,{type:'reject',message:'This game code does not match the active instructor room.'});return null}
  const pid=String(data.pid||'').slice(0,80);
  if(!pid){if(sendWelcome)safeSend(conn,{type:'reject',message:'Could not identify this player. Refresh and try again.'});return null}
  const existing=players[pid];
  const maxPlayers=roomMaxPlayers();
  if(!existing&&studentPlayerCount()>=maxPlayers){if(sendWelcome)safeSend(conn,{type:'reject',message:`This room already has the maximum ${maxPlayers} student players.`});return null}
  const isNew=!existing;
  const player=existing||resetPlayerForNewRoom({name:normalizeName(data.name),joinedAt:hostNow()});
  player.name=normalizeName(data.name||player.name);
  player.connected=true;
  players[pid]=player;
  const previous=connections.get(pid);
  if(previous&&previous!==conn){try{previous.close()}catch{}}
  connections.set(pid,conn);
  connPlayers.set(conn.peer,pid);
  renderPlayers();
  saveSnapshot();
  if(sendWelcome)safeSend(conn,{type:'welcome',room,players:publicPlayers(),hostNow:hostNow(),revision:Number(room.revision)||0});
  broadcastPlayers();
  if(isNew)toast(`${player.name} joined the room.`);
  return {pid,player};
}
function handleClientMessage(conn,msg){
  if(!msg||typeof msg!=='object')return;
  if(msg.type==='ping'){safeSend(conn,{type:'pong',clientSentAt:Number(msg.clientSentAt)||0,hostNow:hostNow()});return}
  if(msg.type==='join'){registerJoinedPlayer(conn,msg,true);return}
  const pid=connPlayers.get(conn.peer);if(!pid||!players[pid])return;
  if(msg.type==='ready'){players[pid].ready=true;players[pid].connected=true;broadcastPlayers();return}
  if(msg.type==='answer'){
    const idx=Number(msg.index),p=players[pid];
    if(room.status!=='active'||idx!==Number(room.currentIndex)||!roundIds().includes(pid)||Number(p.currentAnswerIndex)===idx)return;
    const guess=msg.guess==='valid'?'valid':msg.guess==='invalid'?'invalid':'timeout';
    const limitMs=roomQuestionSeconds()*1000,responseMs=Math.max(0,Math.min(limitMs,Number(msg.responseMs)||limitMs));
    p.currentAnswerIndex=idx;p.pendingGuess=guess;p.pendingResponseMs=responseMs;p.lastAnsweredAt=hostNow();
    // Award the score as soon as the answer reaches the instructor. This makes
    // both the host leaderboard and every participant leaderboard update live.
    scoreAnswerImmediately(p,idx,guess,responseMs);
    safeSend(conn,{type:'answerAck',index:idx,accepted:true,hostNow:hostNow()});broadcastPlayers();
    return;
  }
}
function registerConnection(conn){
  // PeerJS metadata lets the instructor register the student immediately,
  // before the fallback `join` message is even processed.
  const metadata=conn?.metadata&&typeof conn.metadata==='object'?conn.metadata:null;
  if(metadata)registerJoinedPlayer(conn,metadata,false);
  conn.on('open',()=>{
    const pid=connPlayers.get(conn.peer);
    if(pid&&players[pid]){safeSend(conn,{type:'welcome',room,players:publicPlayers(),hostNow:hostNow(),revision:Number(room.revision)||0});broadcastPlayers()}
  });
  conn.on('data',msg=>handleClientMessage(conn,msg));
  conn.on('close',()=>{const pid=connPlayers.get(conn.peer);if(pid&&players[pid]&&connections.get(pid)===conn){players[pid].connected=false;connections.delete(pid);connPlayers.delete(conn.peer);broadcastPlayers()}});
  conn.on('error',()=>{});
}
function launchPeer(code){
  return new Promise((resolve,reject)=>{
    if(!S.peerServiceReady()){reject(new Error('The live connection library did not load. Check your internet connection and refresh.'));return}
    if(peer){try{peer.destroy()}catch{}peer=null}
    let settled=false;
    const p=new Peer(S.hostPeerId(code),{debug:0});peer=p;
    const timeout=setTimeout(()=>{
      if(!settled){settled=true;try{p.destroy()}catch{}reject(new Error('Could not reach the live room service. Check your internet connection.'))}
    },12000);
    p.on('connection',registerConnection);
    p.on('open',()=>{
      $('#hostConnection').textContent='● LIVE ROOM READY';$('#hostConnection').classList.add('ready');
      if(!settled){settled=true;clearTimeout(timeout);resolve()}
      else if(roomCode){broadcastRoom()}
    });
    p.on('error',err=>{
      if(!settled){settled=true;clearTimeout(timeout);reject(err);return}
      $('#hostConnection').textContent='○ LIVE ROOM RECOVERING...';$('#hostConnection').classList.remove('ready');
      toast('Live connection is recovering. Keep this instructor tab open.');
    });
    p.on('disconnected',()=>{
      $('#hostConnection').textContent='○ RECONNECTING ROOM...';$('#hostConnection').classList.remove('ready');
      try{p.reconnect()}catch{}
    });
    p.on('close',()=>{
      $('#hostConnection').textContent='○ ROOM CONNECTION CLOSED';$('#hostConnection').classList.remove('ready');
    });
  });
}

function readHostGrammar(){return S.parseGrammar({nonTerminals:$('#hostNonTerminals').value,terminals:$('#hostTerminals').value,start:$('#hostStartSymbol').value,productionText:$('#hostProductions').value})}
async function createRoom(){
  const err=$('#hostSetupError'),btn=$('#createRoom');err.textContent='';const hostName=$('#hostName').value.trim(),rawCount=Number($('#challengeCount').value),rawPreSeconds=Number($('#preQuestionSeconds').value),rawSeconds=Number($('#questionSeconds').value),rawPoints=Number($('#pointsPerCorrect').value),rawMaxPlayers=Number($('#maxPlayers').value),parsed=readHostGrammar();
  if(hostName.length<2){err.textContent='Enter an instructor name with at least 2 characters.';return}
  if(!Number.isInteger(rawCount)||rawCount<1||rawCount>20){err.textContent='Number of challenges must be from 1 to 20.';return}
  if(!Number.isInteger(rawPreSeconds)||rawPreSeconds<1||rawPreSeconds>60){err.textContent='Before-question countdown must be from 1 to 60 seconds.';return}
  if(!Number.isInteger(rawSeconds)||rawSeconds<5||rawSeconds>120){err.textContent='Question timer must be from 5 to 120 seconds.';return}
  if(!Number.isInteger(rawPoints)||rawPoints<1||rawPoints>100){err.textContent='Points per correct answer must be from 1 to 100.';return}
  if(!Number.isInteger(rawMaxPlayers)||rawMaxPlayers<1||rawMaxPlayers>40){err.textContent='Maximum players must be from 1 to 40.';return}
  if(!parsed.ok){err.textContent=parsed.errors.join(' ');return}
  btn.disabled=true;btn.textContent='CREATING LIVE ROOM...';
  try{
    let created=false,lastErr=null;for(let attempt=0;attempt<8&&!created;attempt++){const code=S.roomCode();try{await launchPeer(code);roomCode=code;created=true}catch(e){lastErr=e;if(e?.type!=='unavailable-id'&&!String(e?.message||'').includes('unavailable'))throw e}}
    if(!created)throw lastErr||new Error('Could not create a unique live room. Try again.');
    challengeCount=rawCount;const grammar=parsed.grammar,questions=S.buildQuestions(grammar,challengeCount,roomCode),hostPlays=$('#hostPlays')?.checked!==false;
    room={hostName,createdAt:hostNow(),revision:0,status:'lobby',currentIndex:-1,countdownDeadline:0,questionStartedAt:0,questionDeadline:0,roundPlayerIds:[],settings:{challengeCount,preQuestionSeconds:rawPreSeconds,seconds:rawSeconds,points:rawPoints,maxPlayers:rawMaxPlayers,hostPlays},grammar,questions};players={};
    if(hostPlays)players[HOST_PLAYER_ID]={...resetPlayerForNewRoom({name:hostName,joinedAt:hostNow()}),name:hostName,isHost:true,ready:true,connected:true};
    history.replaceState({},'',`host.html?room=${roomCode}`);openDashboard();saveSnapshot();openShareRoom();toast(`Room ${roomCode} created with your CFG.`);
  }catch(e){err.textContent=e?.message||'Could not create the live room.';$('#hostConnection').textContent='○ LIVE SERVICE ERROR';$('#hostConnection').classList.remove('ready')}
  finally{btn.disabled=false;btn.textContent='CREATE GAME ROOM'}
}
function openDashboard(){
  $('#hostSetup').classList.add('hidden');$('#hostDashboard').classList.remove('hidden');$('#hostRoomCode').textContent=roomCode;$('#shareLink').value=shareURL(roomCode);
  if($('#hostGrammarSummary'))$('#hostGrammarSummary').textContent=S.grammarText(room.grammar);if($('#hostRoomRules'))$('#hostRoomRules').textContent=`${roomPreQuestionSeconds()}s ready. ${roomQuestionSeconds()}s answer. ${roomPoints()} points per correct answer. Max ${roomMaxPlayers()} student players.`;renderRoom();clearInterval(tickId);tickId=setInterval(tick,150);
}
function openShareRoom(){
  if(!roomCode)return;const modal=$('#roomShareModal'),link=shareURL(roomCode);$('#roomShareCode').textContent=roomCode;$('#roomShareLink').textContent=isShareableWebURL()?link:'LOCAL TEST MODE — use the game code';$('#roomLinkMode').textContent=isShareableWebURL()?'SHAREABLE':'LOCAL FILE';$('#roomLinkMode').classList.toggle('local',!isShareableWebURL());
  $('#roomLinkHint').textContent=isShareableWebURL()?'Students can click this link or enter the game code manually.':'You opened host.html from your computer. Other devices cannot open a file:/// link. Deploy to GitHub Pages or another HTTPS host for a shareable link.';$('#confirmCopyLink').disabled=!isShareableWebURL();$('#confirmCopyLink').textContent=isShareableWebURL()?'COPY STUDENT LINK':'LINK AVAILABLE AFTER DEPLOY';modal.classList.remove('hidden');requestAnimationFrame(()=>modal.classList.add('visible'));
}
function closeShareRoom(){const modal=$('#roomShareModal');modal.classList.remove('visible');setTimeout(()=>modal.classList.add('hidden'),180)}
function startCountdown(index){
  if(transitionBusy)return;transitionBusy=true;const now=hostNow();room.status='countdown';room.currentIndex=index;room.countdownDeadline=now+roomPreQuestionSeconds()*1000;room.questionStartedAt=0;room.questionDeadline=0;room.roundPlayerIds=[];room.lastTransitionAt=now;hostSelectedGuess=null;transitionBusy=false;broadcastRoom();renderRoom();
}
function activateQuestion(){
  if(transitionBusy||room.status!=='countdown')return;transitionBusy=true;const now=hostNow();
  // Every successfully connected student participates. The instructor is also included when Instructor Plays Too is enabled.
  const ids=Object.keys(players).filter(pid=>players[pid]&&(pid===HOST_PLAYER_ID?hostIsPlaying():players[pid].connected!==false));
  room.roundPlayerIds=ids;room.status='active';room.questionStartedAt=now;const seconds=roomQuestionSeconds();room.questionDeadline=now+seconds*1000;room.countdownDeadline=0;room.lastTransitionAt=now;hostSelectedGuess=null;transitionBusy=false;broadcastRoom();renderRoom();toast(`Question ${Number(room.currentIndex)+1} is live — ${seconds} seconds to answer.`);
}
function startGame(){const participantCount=Object.keys(players).filter(pid=>pid===HOST_PLAYER_ID?hostIsPlaying():players[pid]?.connected!==false).length;if(!participantCount){toast('Wait for at least one student to join, or enable Instructor Plays Too.');return}startCountdown(0);toast(`Game starts in ${roomPreQuestionSeconds()} seconds.`)}
function finalizeRound(){
  const idx=Number(room.currentIndex),q=currentQuestion();if(!q)return;
  for(const pid of roundIds()){
    const p=players[pid];if(!p)continue;
    const answered=Number(p.currentAnswerIndex)===idx;
    const guess=answered?p.pendingGuess:'timeout';
    const timedOut=!answered||guess==='timeout';
    const correct=!timedOut&&((guess==='valid')===q.valid);
    const limitMs=roomQuestionSeconds()*1000;
    const responseMs=answered?Math.max(0,Math.min(limitMs,p.pendingResponseMs||limitMs)):limitMs;
    if(!answered)p.currentAnswerIndex=idx;
    // Submitted answers were already scored in real time. Only unanswered
    // players are finalized here, preventing points from being added twice.
    if(Number(p.scoredAnswerIndex)!==idx)scoreAnswerImmediately(p,idx,'timeout',limitMs);
    p.lastGuess=timedOut?'timeout':guess;
    p.lastTimedOut=timedOut;
    p.lastCorrect=correct;
    p.lastPoints=correct?roomPoints():0;
    p.lastResponseMs=responseMs;
    p.pendingGuess=null;
    p.pendingResponseMs=0;
  }
}
function reveal(){
  if(transitionBusy||room.status!=='active')return;transitionBusy=true;finalizeRound();room.status='reveal';room.questionDeadline=0;room.revealedAt=hostNow();room.lastTransitionAt=room.revealedAt;transitionBusy=false;broadcastRoom();renderRoom();toast('Round complete. Correct answer and leaderboard are now visible.');
}
function advance(){if(transitionBusy||room.status!=='reveal')return;const idx=Number(room.currentIndex||0);if(idx+1>=challengeCount){endGame();return}startCountdown(idx+1);toast(`Next question starts in ${roomPreQuestionSeconds()} seconds.`)}
function endGame(){if(!roomCode||room.status==='ended')return;transitionBusy=true;room.status='ended';room.endedAt=hostNow();room.lastTransitionAt=room.endedAt;room.questionDeadline=0;room.countdownDeadline=0;transitionBusy=false;broadcastRoom();renderRoom();toast('Class game ended. Final leaderboard is locked in.')}
function tick(){
  if(!roomCode)return;const now=hostNow();
  if(now-lastHeartbeatAt>=1000){lastHeartbeatAt=now;broadcast({...roomPacket(),type:'roomState',heartbeat:true});}
  if(room.status==='countdown'){
    const readySeconds=roomPreQuestionSeconds(),ms=Math.max(0,Number(room.countdownDeadline||0)-now),sec=Math.ceil(ms/1000),pct=Math.max(0,Math.min(100,ms/(readySeconds*1000)*100));$('#hostTimer').textContent=S.formatCountdown(sec);$('#hostTimerBar').style.width=pct+'%';$('#hostTimerBar').classList.toggle('danger',sec<=3);if(ms<=0)activateQuestion();
  }else if(room.status==='active'){
    const totalSeconds=roomQuestionSeconds(),ms=Math.max(0,Number(room.questionDeadline||0)-now),sec=Math.ceil(ms/1000),pct=Math.max(0,Math.min(100,ms/(totalSeconds*1000)*100));$('#hostTimer').textContent=S.formatCountdown(sec);$('#hostTimerBar').style.width=pct+'%';$('#hostTimerBar').classList.toggle('danger',sec<=5);if(ms<=0)reveal();
  }else if(room.status==='reveal'){$('#hostTimer').textContent='NO TIMER';$('#hostTimerBar').style.width='0%';$('#hostTimerBar').classList.remove('danger')}
  else{$('#hostTimer').textContent=room.status==='lobby'?S.formatCountdown(roomPreQuestionSeconds()):'00:00';$('#hostTimerBar').style.width=room.status==='lobby'?'100%':'0%';$('#hostTimerBar').classList.remove('danger')}
}
function manualNext(){if(room.status==='reveal')advance()}
async function copyText(text,label){try{await navigator.clipboard.writeText(text);toast(`${label} copied.`)}catch{const t=document.createElement('textarea');t.value=text;document.body.appendChild(t);t.select();document.execCommand('copy');t.remove();toast(`${label} copied.`)}}
function copyCode(){if(roomCode)openShareRoom()}function copyLink(){if(roomCode)openShareRoom()}function confirmCopyCode(){if(roomCode)copyText(roomCode,'Game code')}function confirmCopyLink(){const text=$('#shareLink').value;if(text&&isShareableWebURL())copyText(text,'Student link')}
async function restoreSnapshotIfRequested(){
  const q=new URLSearchParams(location.search).get('room');if(!q)return false;let snap=null;try{snap=JSON.parse(localStorage.getItem(HOST_SNAPSHOT_KEY)||'null')}catch{}if(!snap||snap.roomCode!==q||!snap.room)return false;
  try{roomCode=q;room=snap.room;players=snap.players||{};challengeCount=Number(room.settings?.challengeCount||20);for(const [id,p] of Object.entries(players))p.connected=id===HOST_PLAYER_ID;await launchPeer(roomCode);openDashboard();broadcastRoom();toast('Instructor room restored. Students can reconnect.');return true}catch{return false}
}
async function setup(){
  const create=$('#createRoom');create.disabled=false;create.textContent='CREATE GAME ROOM';
  if(S.peerServiceReady()){$('#hostConnection').textContent='● LIVE SERVICE READY';$('#hostConnection').classList.add('ready')}else{$('#hostConnection').textContent='○ LIVE SERVICE UNAVAILABLE';$('#hostSetupError').textContent='The live connection library could not load. Connect to the internet and refresh.'}
  create.addEventListener('click',createRoom);$('#startGame').addEventListener('click',startGame);$('#nextQuestion').addEventListener('click',manualNext);$('#endGame').addEventListener('click',endGame);$('#copyCode').addEventListener('click',copyCode);$('#copyLink').addEventListener('click',copyLink);$('#confirmCopyCode').addEventListener('click',confirmCopyCode);$('#confirmCopyLink').addEventListener('click',confirmCopyLink);$('#closeRoomShare').addEventListener('click',closeShareRoom);$('#continueToLobby').addEventListener('click',closeShareRoom);
  $('#hostGuessValid')?.addEventListener('click',()=>chooseHostGuess('valid'));$('#hostGuessInvalid')?.addEventListener('click',()=>chooseHostGuess('invalid'));$('#hostSubmitAnswer')?.addEventListener('click',submitHostAnswer);
  $('#roomShareModal').addEventListener('click',e=>{if(e.target.matches('[data-close-share]'))closeShareRoom()});document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#roomShareModal').classList.contains('hidden'))closeShareRoom()});await restoreSnapshotIfRequested();
}
window.addEventListener('beforeunload',saveSnapshot);document.addEventListener('DOMContentLoaded',setup);
