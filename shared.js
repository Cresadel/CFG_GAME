(function(){
  const DEFAULT_GRAMMAR={nonTerminals:['S'],terminals:['a','b'],start:'S',productions:{S:[['a','S','b'],['a','b']]},productionText:'S → aSb | ab'};
  const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  function escapeHTML(s=''){return String(s).replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));}
  function roomCode(){let s='';for(let i=0;i<6;i++)s+=alphabet[Math.floor(Math.random()*alphabet.length)];return s;}
  function playerId(){return 'p_'+Math.random().toString(36).slice(2,10)+Date.now().toString(36).slice(-5);}
  function hostPeerId(code){return `cfgquest-${String(code||'').toLowerCase()}`;}
  function seededRandom(seedText='cfgquest'){
    let seed=2166136261;for(const ch of seedText){seed^=ch.charCodeAt(0);seed=Math.imul(seed,16777619);}
    return ()=>{seed+=0x6D2B79F5;let t=seed;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296;};
  }
  function seededShuffle(items,seedText){const rand=seededRandom(seedText),a=[...items];for(let i=a.length-1;i>0;i--){const j=Math.floor(rand()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
  function getPlayerSession(){try{return JSON.parse(localStorage.getItem('cfgQuestSession')||'null');}catch{return null;}}
  function setPlayerSession(v){localStorage.setItem('cfgQuestSession',JSON.stringify(v));}
  function clearPlayerSession(){localStorage.removeItem('cfgQuestSession');}
  function sound(type){
    if(localStorage.getItem('cfgSoundMuted')==='1')return;
    const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
    const ctx=new AC(),now=ctx.currentTime,notes=type==='correct'?[523.25,659.25,783.99,1046.5]:[220,174.61,146.83];
    notes.forEach((freq,i)=>{const o=ctx.createOscillator(),g=ctx.createGain();o.type=type==='correct'?'sine':'sawtooth';o.frequency.setValueAtTime(freq,now+i*.09);g.gain.setValueAtTime(.0001,now+i*.09);g.gain.exponentialRampToValueAtTime(type==='correct'?.16:.10,now+i*.09+.015);g.gain.exponentialRampToValueAtTime(.0001,now+i*.09+.16);o.connect(g).connect(ctx.destination);o.start(now+i*.09);o.stop(now+i*.09+.18);});
    setTimeout(()=>ctx.close(),900);
  }
  function formatCountdown(sec){return `00:${Math.max(0,Number(sec)||0).toString().padStart(2,'0')}`;}
  function csv(v){return String(v||'').replace(/[{}]/g,'').split(',').map(x=>x.trim()).filter(Boolean);}
  function unique(a){return [...new Set(a)];}
  function normalizeArrow(v){return String(v||'').replace(/⇒|→|::=/g,'->');}
  function epsilonText(v){return /^(?:ε|ϵ|epsilon|eps|lambda|λ)$/i.test(String(v||'').trim());}

  function tokenizeRhs(text,symbols){
    const raw=String(text||'').trim();if(!raw||epsilonText(raw))return [];
    if(/\s/.test(raw))return raw.split(/\s+/).filter(Boolean).flatMap(part=>part.split(',').filter(Boolean));
    const known=[...symbols].sort((a,b)=>b.length-a.length),out=[];let i=0;
    while(i<raw.length){
      let found='';for(const sym of known){if(sym&&raw.startsWith(sym,i)){found=sym;break;}}
      if(!found)return {error:`Unknown symbol near “${raw.slice(i)}”. Add spaces between multi-character symbols.`};
      out.push(found);i+=found.length;
    }
    return out;
  }

  function parseGrammar(input){
    const nonTerminals=unique(csv(input?.nonTerminals??input?.nonTerminal));
    const terminals=unique(csv(input?.terminals??input?.terminal));
    const start=String(input?.start??input?.startSymbol??'').trim();
    const productionText=String(input?.productionText??input?.production??'').trim();
    const errors=[];
    if(!nonTerminals.length)errors.push('Enter at least one non-terminal.');
    if(!terminals.length)errors.push('Enter at least one terminal.');
    if(!start)errors.push('Enter a starting symbol.');
    if(start&&!nonTerminals.includes(start))errors.push('The starting symbol must be listed under Non-Terminals.');
    const overlap=nonTerminals.filter(x=>terminals.includes(x));if(overlap.length)errors.push(`A symbol cannot be both terminal and non-terminal: ${overlap.join(', ')}.`);
    if(terminals.some(t=>!t))errors.push('Terminal symbols cannot be empty.');
    if(!productionText)errors.push('Enter at least one production rule.');
    if(errors.length)return {ok:false,errors};

    const productions={};nonTerminals.forEach(n=>productions[n]=[]);
    const normalized=normalizeArrow(productionText).replace(/\r/g,'');
    const statements=normalized.split(/\n|;/).map(x=>x.trim()).filter(Boolean);
    const allSymbols=[...nonTerminals,...terminals];
    for(const statement of statements){
      const arrow=statement.indexOf('->');
      if(arrow<0){errors.push(`Production “${statement}” needs → or ->.`);continue;}
      const lhs=statement.slice(0,arrow).trim(),rhsText=statement.slice(arrow+2).trim();
      if(!nonTerminals.includes(lhs)){errors.push(`Production left side “${lhs}” must be a declared non-terminal.`);continue;}
      if(!rhsText){errors.push(`Production ${lhs} needs a right side.`);continue;}
      for(const altText of rhsText.split('|')){
        const tokenized=tokenizeRhs(altText,allSymbols);
        if(tokenized?.error){errors.push(`${lhs} → ${altText.trim()}: ${tokenized.error}`);continue;}
        const unknown=tokenized.filter(s=>!allSymbols.includes(s));
        if(unknown.length){errors.push(`Unknown symbol(s) in ${lhs}: ${unique(unknown).join(', ')}.`);continue;}
        productions[lhs].push(tokenized);
      }
    }
    for(const n of nonTerminals)if(!productions[n].length)errors.push(`Non-terminal ${n} has no production rule.`);
    if(errors.length)return {ok:false,errors};
    return {ok:true,grammar:{nonTerminals,terminals,start,productions,productionText}};
  }

  function grammarText(g){
    if(!g)return '';
    return `G = { N, T, P, S }\nN = { ${g.nonTerminals.join(', ')} }\nT = { ${g.terminals.join(', ')} }\nP = { ${g.productionText} }\nS = { ${g.start} }`;
  }

  function stateKey(s){return `${s.lhs}\u0001${s.rhs.join('\u0002')}\u0001${s.dot}\u0001${s.start}`;}
  function parseString(grammar,input){
    const g=grammar||DEFAULT_GRAMMAR,text=String(input??''),n=text.length;
    const chart=Array.from({length:n+1},()=>[]),seen=Array.from({length:n+1},()=>new Set());
    const add=(pos,state)=>{if(pos<0||pos>n)return false;const key=stateKey(state);if(seen[pos].has(key))return false;seen[pos].add(key);chart[pos].push(state);return true;};
    add(0,{lhs:'§START',rhs:[g.start],dot:0,start:0,children:[]});
    for(let i=0;i<=n;i++){
      for(let p=0;p<chart[i].length;p++){
        const st=chart[i][p];
        if(st.dot<st.rhs.length){
          const sym=st.rhs[st.dot];
          if(g.nonTerminals.includes(sym)){
            for(const rhs of g.productions[sym]||[])add(i,{lhs:sym,rhs,dot:0,start:i,children:[]});
          }else if(text.startsWith(sym,i)){
            add(i+sym.length,{lhs:st.lhs,rhs:st.rhs,dot:st.dot+1,start:st.start,children:[...st.children,{label:sym,terminal:true,children:[]}]});
          }
        }else{
          const node={label:st.lhs,terminal:false,children:st.children.length?st.children:[{label:'ε',terminal:true,epsilon:true,children:[]}]};
          for(const prev of chart[st.start]){
            if(prev.dot<prev.rhs.length&&prev.rhs[prev.dot]===st.lhs){
              add(i,{lhs:prev.lhs,rhs:prev.rhs,dot:prev.dot+1,start:prev.start,children:[...prev.children,node]});
            }
          }
        }
      }
    }
    const accepted=chart[n].find(st=>st.lhs==='§START'&&st.start===0&&st.dot===1);
    return {valid:!!accepted,tree:accepted?.children?.[0]||null};
  }

  function terminalLength(form,g){return form.filter(s=>g.terminals.includes(s)).reduce((sum,s)=>sum+s.length,0);}
  function generateValidStrings(grammar,{limit=240,maxSteps=10,maxLength=12}={}){
    const g=grammar||DEFAULT_GRAMMAR,queue=[{form:[g.start],steps:0}],seen=new Set([g.start]),results=[];
    while(queue.length&&results.length<limit){
      const {form,steps}=queue.shift(),idx=form.findIndex(s=>g.nonTerminals.includes(s));
      if(idx<0){const value=form.join('');if(value.length<=maxLength&&!results.includes(value))results.push(value);continue;}
      if(steps>=maxSteps||terminalLength(form,g)>maxLength)continue;
      const nt=form[idx];
      for(const rhs of g.productions[nt]||[]){
        const next=[...form.slice(0,idx),...rhs,...form.slice(idx+1)];
        if(terminalLength(next,g)>maxLength||next.length>30)continue;
        const key=next.join('\u0001');if(seen.has(key))continue;seen.add(key);queue.push({form:next,steps:steps+1});
      }
    }
    return results;
  }

  function randomTerminalString(g,rand,minTokens=1,maxTokens=7){
    const count=minTokens+Math.floor(rand()*(maxTokens-minTokens+1));let out='';
    for(let i=0;i<count;i++)out+=g.terminals[Math.floor(rand()*g.terminals.length)]||'';
    return out;
  }
  function mutateString(value,g,rand){
    const terms=g.terminals,ops=['append','prepend','delete','replace','duplicate'];const op=ops[Math.floor(rand()*ops.length)],t=terms[Math.floor(rand()*terms.length)]||'';
    if(op==='append')return value+t;if(op==='prepend')return t+value;if(op==='duplicate')return value+t+t;
    if(!value)return t;
    const at=Math.floor(rand()*value.length);
    if(op==='delete')return value.slice(0,at)+value.slice(at+1);
    return value.slice(0,at)+t+value.slice(at+1);
  }

  function buildQuestions(grammar,count=20,seed='cfgquest'){
    const g=grammar||DEFAULT_GRAMMAR,target=Math.max(1,Math.min(20,Number(count)||20)),rand=seededRandom(seed);
    const maxTerm=Math.max(...g.terminals.map(t=>t.length),1),valid=generateValidStrings(g,{limit:300,maxSteps:12,maxLength:Math.max(10,maxTerm*8)}).filter(v=>parseString(g,v).valid);
    const invalid=[],seenInvalid=new Set();
    const addInvalid=v=>{if(v==null||seenInvalid.has(v))return;const parsed=parseString(g,v);if(!parsed.valid){seenInvalid.add(v);invalid.push(v);}};
    for(const v of valid){for(let k=0;k<3;k++)addInvalid(mutateString(v,g,rand));if(invalid.length>=target*2)break;}
    for(let tries=0;tries<1200&&invalid.length<target*3;tries++)addInvalid(randomTerminalString(g,rand,1,Math.min(9,3+Math.ceil(target/4))));
    const shuffledValid=seededShuffle(valid,seed+'-valid'),shuffledInvalid=seededShuffle(invalid,seed+'-invalid'),questions=[];
    let vi=0,ii=0;
    while(questions.length<target&&(vi<shuffledValid.length||ii<shuffledInvalid.length)){
      const wantValid=questions.length%2===0;
      if(wantValid&&vi<shuffledValid.length){questions.push({value:shuffledValid[vi++],valid:true});continue;}
      if(ii<shuffledInvalid.length){questions.push({value:shuffledInvalid[ii++],valid:false});continue;}
      if(vi<shuffledValid.length){questions.push({value:shuffledValid[vi++],valid:true});continue;}
    }
    const fallbackValid=shuffledValid[0]??'';
    while(questions.length<target){
      let v=randomTerminalString(g,rand,1,10),parsed=parseString(g,v),guard=0;
      while(parsed.valid&&guard++<100){v=randomTerminalString(g,rand,1,10);parsed=parseString(g,v);}
      if(!parsed.valid)questions.push({value:v,valid:false});else questions.push({value:fallbackValid,valid:true});
    }
    return seededShuffle(questions,seed+'-questions').slice(0,target);
  }

  function formatSentential(symbols){
    const arr=symbols.filter(s=>s!=='ε');
    return arr.every(s=>String(s).length===1)?arr.join(''):arr.join(' ');
  }
  function derivationFromTree(tree,grammar){
    if(!tree)return [];
    const g=grammar||DEFAULT_GRAMMAR,steps=[g.start],sentential=[g.start];
    function walk(node){
      if(!node||node.terminal)return;
      const idx=sentential.findIndex(s=>g.nonTerminals.includes(s));
      if(idx>=0){const repl=(node.children||[]).filter(c=>!c.epsilon).map(c=>c.label);sentential.splice(idx,1,...repl);steps.push(formatSentential(sentential));}
      for(const child of node.children||[])if(!child.terminal)walk(child);
    }
    walk(tree);return unique(steps);
  }
  function explainString(value,grammar){
    const g=grammar||DEFAULT_GRAMMAR,parsed=parseString(g,value);
    if(!parsed.valid)return `INVALID — no derivation from the start symbol ${g.start} produces “${value}” using the instructor's production rules.`;
    const steps=derivationFromTree(parsed.tree,g);
    return `VALID — “${value}” can be derived from ${g.start}${steps.length>1?`. Derivation: ${steps.join(' → ')}`:'.'}`;
  }

  function peerServiceReady(){return typeof window.Peer==='function';}
  window.CFGShared={DEFAULT_GRAMMAR,escapeHTML,roomCode,playerId,hostPeerId,seededShuffle,getPlayerSession,setPlayerSession,clearPlayerSession,sound,formatCountdown,parseGrammar,grammarText,parseString,generateValidStrings,buildQuestions,derivationFromTree,explainString,peerServiceReady};
})();
