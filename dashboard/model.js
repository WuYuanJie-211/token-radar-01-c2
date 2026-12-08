(function(scope) {
"use strict";
const DEFAULT_SCENARIO = {ticket:5000,dropShare:0.07,tbillRate:0.04,horizonDays:84};
const VERDICT_RULES = 'FARM: net > $0, net/hr >= $15 and token-presence score >= 25%. MARGINAL: net > $0 but fails FARM. SKIP: net <= $0.';
const BE_DEFINITION = 'BE = Breakeven Ticket $: smallest ticket covering gas and opportunity cost, before labor; Unviable = no profitable ticket.';
const ROUNDING_NOTE = 'Displayed integers round unrounded USD calculations independently; apparent $1 differences are rounding.';
const COVERAGE_NOTE = 'P10-P90 hits 69% vs 80%: heavy-tailed crypto MCap and cohort shift can cause undercoverage.';
const clip = (value,low,high) => Math.max(low,Math.min(high,value));
const round2 = value => Math.round(value*100)/100;
const round4 = value => Math.round(value*10000)/10000;
const order = (left,right) => left<right?-1:left>right?1:0;
const average = values => values.reduce((sum,value)=>sum+value,0)/Math.max(1,values.length);
const rmse = errors => Math.sqrt(average(errors.map(error=>error*error)));
const logMCap = row => Math.log10(Math.max(1,row.mcap_usd));
function quantile(sorted,fraction) {
  if(!sorted.length) return 0;
  const position=clip(fraction,0,1)*(sorted.length-1),lo=Math.floor(position),hi=Math.ceil(position);
  return sorted[lo]+(sorted[hi]-sorted[lo])*(position-lo);
}
function seededRandom(seed) {
  let state=seed>>>0;
  return function() { state=(state+1831565813)>>>0;let word=Math.imul(state^(state>>>15),1|state);word^=word+Math.imul(word^(word>>>7),61|word);return ((word^(word>>>14))>>>0)/4294967296; };
}
function dateValue(value) {
  const parts=value&&/^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return parts?Date.UTC(+parts[1],+parts[2]-1,+parts[3]):null;
}
function digestText(text) {
  let first=2166136261,second=2654435769;
  for(let index=0;index<text.length;index++){const code=text.charCodeAt(index);first=Math.imul(first^code,16777619)>>>0;second=Math.imul(second^(code+index),16777619)>>>0;}
  return first.toString(16).padStart(8,"0")+second.toString(16).padStart(8,"0");
}
function solveLinear(matrix,target) {
  const size=target.length,work=matrix.map((row,index)=>row.concat(target[index]));
  for(let col=0;col<size;col++) {
    let pivot=col;for(let row=col+1;row<size;row++)if(Math.abs(work[row][col])>Math.abs(work[pivot][col]))pivot=row;
    [work[col],work[pivot]]=[work[pivot],work[col]];
    const scale=Math.abs(work[col][col])>1e-12?work[col][col]:1e-12;
    for(let cell=col;cell<=size;cell++)work[col][cell]/=scale;
    for(let row=0;row<size;row++)if(row!==col){const factor=work[row][col];for(let cell=col;cell<=size;cell++)work[row][cell]-=factor*work[col][cell];}
  }
  return work.map(row=>row[size]);
}
function fitMCap(rows,targets,penalty=15) {
  const y=targets||rows.map(logMCap),ratios=rows.map((row,index)=>y[index]-Math.log10(Math.max(1,row.tvl_usd))),prior=average(ratios),sums=Object.create(null),counts=Object.create(null);
  rows.forEach((row,index)=>{sums[row.category]=(sums[row.category]||0)+ratios[index]-prior;counts[row.category]=(counts[row.category]||0)+1;});
  function category(category,index) {let sum=sums[category]||0,count=counts[category]||0;if(index>=0&&rows[index].category===category){sum-=ratios[index]-prior;count--;}return sum/(count+10);}
  function features(row,index) {return [Math.log10(row.tvl_usd+1),row.change_7d==null?0:clip(row.change_7d,-60,150)/100,row.change_30d==null?0:clip(row.change_30d,-80,250)/100,Math.log10(row.age_days+1),Math.log10(Math.max(1,row.chains.length)),category(row.category,index)];}
  const raw=rows.map(features),width=6,means=[],scales=[];
  for(let col=0;col<width;col++){means[col]=average(raw.map(row=>row[col]));const variance=raw.reduce((sum,row)=>sum+(row[col]-means[col])**2,0);scales[col]=variance>1e-8?Math.sqrt(variance/Math.max(1,rows.length)):1;}
  const gram=Array.from({length:width+1},()=>Array(width+1).fill(0)),rhs=Array(width+1).fill(0);
  raw.forEach((row,index)=>{const x=[1,...row.map((value,col)=>(value-means[col])/scales[col])];for(let col=0;col<=width;col++){rhs[col]+=x[col]*y[index];for(let other=0;other<=width;other++)gram[col][other]+=x[col]*x[other];}});
  for(let col=1;col<=width;col++)gram[col][col]+=penalty;
  const coefficients=solveLinear(gram,rhs);
  return {coefficients,tvlSlope:coefficients[1]/scales[0],predict(row){const x=features(row,-1),contrib=x.map((value,col)=>coefficients[col+1]*(value-means[col])/scales[col]);return {log10:coefficients[0]+contrib.reduce((sum,value)=>sum+value,0),contrib};}};
}
function fitPresence(rows,targets) {
  const y=targets||rows.map(row=>row._y),prior=clip(average(y),0.01,0.99),intercept=Math.log(prior/(1-prior)),sums=Object.create(null),counts=Object.create(null);
  rows.forEach((row,index)=>{sums[row.category]=(sums[row.category]||0)+y[index];counts[row.category]=(counts[row.category]||0)+1;});
  function features(row,index) {let sum=sums[row.category]||0,count=counts[row.category]||0;if(index>=0){sum-=y[index];count--;}const rate=clip((sum+5*prior)/(count+5),0.01,0.99);return [1,Math.log(rate/(1-rate))-intercept,Math.log10(row.age_days+1)-2.5,Math.log10(row.tvl_usd+1)-7,row.change_7d==null?0:clip(row.change_7d,-60,150)/100];}
  const sigmoid=value=>1/(1+Math.exp(-clip(value,-20,20))),weights=[intercept,0,0,0,0];
  for(let iteration=0;iteration<10;iteration++) {
    const gradient=Array(5).fill(0),hessian=Array.from({length:5},()=>Array(5).fill(0));
    rows.forEach((row,index)=>{const x=features(row,index),prob=sigmoid(x.reduce((sum,value,col)=>sum+weights[col]*value,0)),variance=Math.max(1e-6,prob*(1-prob));for(let col=0;col<5;col++){gradient[col]+=(y[index]-prob)*x[col];for(let other=0;other<5;other++)hessian[col][other]+=variance*x[col]*x[other];}});
    for(let col=1;col<5;col++){gradient[col]-=2*weights[col];hessian[col][col]+=2;}hessian[0][0]+=1e-6;
    const delta=solveLinear(hessian,gradient);for(let col=0;col<5;col++)weights[col]+=delta[col];
  }
  return {weights,prior,predict(row){const x=features(row,-1),contrib=x.slice(1).map((value,index)=>value*weights[index+1]);return {prob:sigmoid(weights[0]+contrib.reduce((sum,value)=>sum+value,0)),contrib};}};
}
function classify(snapshot) {
  const asOf=dateValue(snapshot.as_of)||Date.UTC(2026,10,14),watchlist=new Set(snapshot.watchlist||[]),ranked=[],liveMcap=[],liveTicker=[],excluded=[],reasons=Object.create(null),floor=snapshot.floor_usd||50000000;
  for(const protocol of snapshot.protocols) {
    const watched=watchlist.has(protocol.slug);let reason=null;
    if(!watched){if(protocol.category==="CEX"||/^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i.test(protocol.name))reason="CEX / Exchange";else if(["Bridge","Canonical Bridge"].includes(protocol.category))reason="Bridge";else if(["Liquid Staking","Liquid Restaking","Restaked BTC"].includes(protocol.category))reason="Liquid Staking / Restaking";else if(/\b(wrapped|staked|staking)\b/i.test(protocol.name))reason="Wrapped / Staked Wrapper";else if(/\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/.test(protocol.name))reason="Versioned Fork";}
    if(reason){excluded.push({slug:protocol.slug,reason});reasons[reason]=(reasons[reason]||0)+1;continue;}
    const listed=dateValue(protocol.listed_at),row={...protocol,category:protocol.category||"Other",chains:Array.isArray(protocol.chains)&&protocol.chains.length?protocol.chains.slice():["Ethereum"],age_days:listed==null?365:Math.max(1,Math.floor((asOf-listed)/86400000)),is_watchlist:watched};
    if(row.gecko_id!==null||row.symbol!==null||row.mcap_usd>0)(row.mcap_usd>0&&row.tvl_usd>0?liveMcap:liveTicker).push(row);
    else {row.cohort=watched?"watchlist":row.tvl_usd>=floor?"offlist_ranked":"early_gem";ranked.push(row);}
  }
  if(ranked.length+liveMcap.length+liveTicker.length+excluded.length!==snapshot.protocols.length)throw Error("Universe does not reconcile");
  for(const rows of [ranked,liveMcap,liveTicker])rows.sort((a,b)=>order(a.slug,b.slug));
  const audit={total:snapshot.protocols.length,ranked_total:ranked.length,watchlist:ranked.filter(row=>row.is_watchlist).length,offlist_ranked:ranked.filter(row=>row.cohort==="offlist_ranked").length,early_gem:ranked.filter(row=>row.cohort==="early_gem").length,live_total:liveMcap.length+liveTicker.length,live_mcap:liveMcap.length,live_ticker_only:liveTicker.length,excluded_total:excluded.length,excluded_by_reason:Object.entries(reasons).map(([reason,count])=>({reason,count})).sort((a,b)=>b.count-a.count||order(a.reason,b.reason))};
  return {ranked,liveMcap,liveTicker,audit};
}
function validateMCap(rows) {
  const targets=rows.map(logMCap),full=fitMCap(rows,targets),baselineErrors=[],looErrors=[],residuals=[];
  for(let held=0;held<rows.length;held++){const train=rows.filter((_,index)=>index!==held),y=targets.filter((_,index)=>index!==held),ratio=quantile(train.map((row,index)=>y[index]-Math.log10(row.tvl_usd)).sort((a,b)=>a-b),0.5),prediction=fitMCap(train,y).predict(rows[held]).log10;baselineErrors.push(Math.log10(rows[held].tvl_usd)+ratio-targets[held]);looErrors.push(prediction-targets[held]);residuals.push(targets[held]-prediction);}
  const sorted=residuals.slice().sort((a,b)=>a-b),trim=Math.floor(sorted.length*0.1),duan=average(sorted.slice(trim,sorted.length-trim).map(value=>10**value));
  const quantiles={q10:quantile(sorted,0.1),q25:quantile(sorted,0.25),q50:quantile(sorted,0.5),q75:quantile(sorted,0.75),q90:quantile(sorted,0.9)};
  const dated=rows.filter(row=>row.listed_at).sort((a,b)=>order(a.listed_at,b.listed_at)||order(a.slug,b.slug)),split=Math.floor(dated.length/2),older=dated.slice(0,split),younger=dated.slice(split),oldY=older.map(logMCap),ageModel=fitMCap(older,oldY),oldRatio=quantile(older.map((row,index)=>oldY[index]-Math.log10(row.tvl_usd)).sort((a,b)=>a-b),0.5);
  const ageErrors=younger.map(row=>ageModel.predict(row).log10-logMCap(row)),ageBase=younger.map(row=>Math.log10(row.tvl_usd)+oldRatio-logMCap(row)),calibration=[];
  // This is an age cohort split on one snapshot, not a temporal backtest.
  for(let held=0;held<older.length;held++)calibration.push(oldY[held]-fitMCap(older.filter((_,index)=>index!==held),oldY.filter((_,index)=>index!==held)).predict(older[held]).log10);
  calibration.sort((a,b)=>a-b);
  const coverage=(low,high)=>Math.round(100*ageErrors.filter(error=>-error>=quantile(calibration,low)&&-error<=quantile(calibration,high)).length/Math.max(1,ageErrors.length));
  const random=seededRandom(42),bootModels=[];let positive=0;
  for(let draw=0;draw<100;draw++){const sample=[],y=[];for(let index=0;index<rows.length;index++){const pick=Math.floor(random()*rows.length);sample.push(rows[pick]);y.push(targets[pick]);}const model=fitMCap(sample,y);bootModels.push(model);if(model.tvlSlope>0)positive++;}
  const shuffled=targets.slice();for(let index=shuffled.length-1;index>0;index--){const pick=Math.floor(random()*(index+1));[shuffled[index],shuffled[pick]]=[shuffled[pick],shuffled[index]];}
  let placeboLoss=0,placeboTotal=0;const center=average(targets);
  for(let fold=0;fold<5;fold++){const train=[],y=[],test=[],truth=[];rows.forEach((row,index)=>{if(index%5===fold){test.push(row);truth.push(shuffled[index]);}else{train.push(row);y.push(shuffled[index]);}});const model=fitMCap(train,y);test.forEach((row,index)=>{placeboLoss+=(model.predict(row).log10-truth[index])**2;placeboTotal+=(truth[index]-center)**2;});}
  const placebo=1-placeboLoss/Math.max(1e-8,placeboTotal),base=rmse(baselineErrors),fit=rmse(rows.map((row,index)=>full.predict(row).log10-targets[index])),loo=rmse(looErrors),age=rmse(ageErrors),ageBaseline=rmse(ageBase);
  const metrics={n:rows.length,dated_n:dated.length,age_train_n:older.length,age_test_n:younger.length,tvl_slope:round4(full.tvlSlope),intercept:round4(full.coefficients[0]),duan:round4(duan),base_rmse:round4(base),base_factor:round2(10**base),full_rmse:round4(fit),full_factor:round2(10**fit),loocv_rmse:round4(loo),loocv_factor:round2(10**loo),age_base_rmse:round4(ageBaseline),age_base_factor:round2(10**ageBaseline),age_holdout_rmse:round4(age),age_holdout_factor:round2(10**age),hit50_pct:coverage(0.25,0.75),hit80_pct:coverage(0.1,0.9),boot_sign_pct:positive,placebo_r2:round4(placebo),placebo_pass:placebo<=0.02};
  return {full,bootModels,duan:round4(duan),quantiles,metrics};
}
function validatePresence(untokened,tokenized) {
  const rows=untokened.map(row=>({...row,_y:0})).concat(tokenized.map(row=>({...row,_y:1}))).sort((a,b)=>order(a.slug,b.slug)),y=rows.map(row=>row._y),full=fitPresence(rows,y),folds=[];let yes=0,no=0;
  rows.forEach((row,index)=>{folds[index]=row._y?yes++%10:no++%10;});let cvLoss=0,cvRight=0;
  for(let fold=0;fold<10;fold++){const train=rows.filter((_,index)=>folds[index]!==fold),model=fitPresence(train);rows.forEach((row,index)=>{if(folds[index]===fold){const prob=model.predict(row).prob;cvLoss+=(prob-row._y)**2;if((prob>=0.5?1:0)===row._y)cvRight++;}});}
  const byTvl=rows.slice().sort((a,b)=>b.tvl_usd-a.tvl_usd||order(a.slug,b.slug)),train=byTvl.filter((_,index)=>index%2===0),test=byTvl.filter((_,index)=>index%2!==0),heldModel=fitPresence(train);let holdLoss=0,holdRight=0;
  for(const row of test){const prob=heldModel.predict(row).prob;holdLoss+=(prob-row._y)**2;if((prob>=0.5?1:0)===row._y)holdRight++;}
  const random=seededRandom(42),sign=full.weights[2]>=0?1:-1;let stable=0;
  for(let draw=0;draw<100;draw++){const sample=[];for(let index=0;index<rows.length;index++)sample.push(rows[Math.floor(random()*rows.length)]);if((fitPresence(sample).weights[2]>=0?1:-1)===sign)stable++;}
  const shuffled=y.slice();for(let index=shuffled.length-1;index>0;index--){const pick=Math.floor(random()*(index+1));[shuffled[index],shuffled[pick]]=[shuffled[pick],shuffled[index]];}let placebo=0;
  for(let fold=0;fold<5;fold++){const sample=[],truth=[];rows.forEach((row,index)=>{if(index%5!==fold){sample.push(row);truth.push(shuffled[index]);}});const model=fitPresence(sample,truth);rows.forEach((row,index)=>{if(index%5===fold)placebo+=(model.predict(row).prob-shuffled[index])**2;});}
  const base=full.prior*(1-full.prior);
  return {full,metrics:{n:rows.length,base_rate:round4(full.prior),base_brier:round4(base),cv_brier:round4(cvLoss/rows.length),cv_acc_pct:Math.round(100*cvRight/rows.length),hold_brier:round4(holdLoss/test.length),hold_acc_pct:Math.round(100*holdRight/test.length),boot_sign_pct:stable,placebo_brier:round4(placebo/rows.length),placebo_pass:placebo/rows.length>=base-0.015}};
}
function gasSchedule(chain) {
  const key=(chain||"Ethereum").toLowerCase();
  if(key==="ethereum")return {bridge:14,deposit:9.5,tx:6.5,claim:8,wallet:"EVM wallet"};
  if(["base","arbitrum","optimism","polygon","ink","unichain","scroll","linea","blast","mantle","mode","world chain","zksync era"].includes(key))return {bridge:0.9,deposit:0.35,tx:0.25,claim:0.3,wallet:"EVM L2 wallet"};
  if(["solana","sui","aptos"].includes(key))return {bridge:0.25,deposit:0.04,tx:0.03,claim:0.04,wallet:chain+" wallet"};
  if(["avalanche","bsc","binance","tron"].includes(key))return {bridge:1.1,deposit:0.45,tx:0.35,claim:0.4,wallet:key==="tron"?"Tron wallet":"EVM wallet"};
  if(key==="bitcoin")return {bridge:6,deposit:4.5,tx:3.5,claim:4,wallet:"Bitcoin wallet"};
  return {bridge:0.65,deposit:0.2,tx:0.15,claim:0.2,wallet:chain+" native wallet"};
}
function buildFarmPlan(row,scenario=DEFAULT_SCENARIO) {
  const ticket=Math.max(100,Number(scenario.ticket)||5000),days=clip(Number(scenario.horizonDays)||84,7,365),money=amount=>"$"+Math.round(amount).toLocaleString("en-US"),chain=row.chains[0]||"Ethereum",second=row.chains[1]||null,gas=gasSchedule(chain),side=second?gasSchedule(second):gas,category=row.category.toLowerCase();
  let deposit,activity,companion,exit;
  if(category.includes("dex")){deposit=`Deploy 75% (${money(ticket*0.75)}) of the active ${money(ticket)} ticket into ${row.name}'s deepest spot LP range on ${chain} across major pairs`;activity=`Rebalance existing ${money(ticket)} ticket via 3 organic swaps on ${chain} over the ${days}d horizon; reuse principal, no extra capital`;companion="a companion LP position";exit=`Claim fees and withdraw both ${row.name} LP positions at the end of the ${days}d horizon (2 claims + 2 withdrawals)`;}
  else if(["lend","cdp","stable"].some(term=>category.includes(term))){deposit=`Supply 75% (${money(ticket*0.75)}) of the active ${money(ticket)} ticket as blue-chip collateral into ${row.name} on ${chain}; no borrowing`;activity=`Maintain the ${money(ticket)} total ticket over ${days}d with 3 supply adjustments using existing principal on ${chain}`;companion="a second isolated market";exit=`Claim available incentives and withdraw both ${row.name} supply positions after ${days}d (2 claims + 2 withdrawals)`;}
  else if(["deriv","basis","predict"].some(term=>category.includes(term))){deposit=`Deposit 75% (${money(ticket*0.75)}) of the active ${money(ticket)} ticket into ${row.name}'s passive liquidity/basis vault on ${chain}; no leveraged legs`;activity=`Maintain the ${money(ticket)} total ticket across ${days}d with 3 organic vault adjustments on ${chain}, reusing principal`;companion="a companion passive vault";exit=`Claim available rebates and redeem both ${row.name} passive vault positions after ${days}d (2 claims + 2 withdrawals)`;}
  else {deposit=`Deposit 75% (${money(ticket*0.75)}) of the active ${money(ticket)} ticket into ${row.name}'s flagship audited vault or curated pool on ${chain}`;activity=`Hold the ${money(ticket)} total ticket over the ${days}d horizon; compound 3 times on ${chain} at roughly ${Math.round(days/4)}d intervals`;companion="a second curated vault";exit=`Claim available rewards and redeem both ${row.name} vault positions after ${days}d (2 claims + 2 withdrawals); check lockups first`;}
  const steps=[
    [gas.bridge,6,`Fund an aged ${gas.wallet} on ${chain} with the active ${money(ticket)} ticket plus gas buffer for ${days}d; verify ${row.name}'s official contracts`],
    [gas.tx,4,`Execute bounded ERC-20/token spend approvals on ${chain} for ${row.name} (avoid unlimited approvals on new vaults)`],
    [gas.deposit,6,deposit+`; target holding period ${days}d`],[gas.tx*3,20,activity],
    [(second?side.bridge:0)+side.tx+side.deposit,second?12:8,`Use remaining 25% (${money(ticket*0.25)}) on ${second||chain}: ${second?"bridge, ":""}approve and ${category.includes("lend")?"supply":"deposit"} ${companion}`],
    [0,5,`Track wallet snapshots, points velocity, and protocol TVL drift mid-horizon on ${chain} without premature exits`],
    [gas.claim+gas.deposit+side.claim+side.deposit,12,exit],
    [0,6,`Sybil & risk hygiene: keep one organic wallet with no circular transfers, cap ${row.name} at <=5% of stack, and check audits`]
  ];
  return steps.map(([cost,minutes,body],index)=>{const gas_usd=round2(cost),suffix=` ($${gas_usd.toFixed(2)} gas; ${minutes} min).`,prefix=`${index+1}. ${body}`;return {text:prefix.length+suffix.length>260?prefix.slice(0,257-suffix.length)+"..."+suffix:prefix+suffix,gas_usd,minutes};});
}
function farmTotals(plan) {
  const total_minutes=plan.reduce((sum,step)=>sum+step.minutes,0),cents=plan.reduce((sum,step)=>sum+Math.round(step.gas_usd*100),0);
  return {total_minutes,total_gas_usd:cents/100,total_hours:total_minutes/60};
}
function rescoreScenario(rows,scenario) {
  const active={...DEFAULT_SCENARIO,...scenario};
  return rows.map(row=>{const ticket=Math.max(100,Number(active.ticket)||5000),share=clip(Number(active.dropShare)||0.07,0.005,0.35),rate=clip(Number(active.tbillRate)>=0?Number(active.tbillRate):0.04,0,0.25),days=clip(Number(active.horizonDays)||84,7,365),farm_plan=buildFarmPlan(row,{...active,ticket,horizonDays:days}),totals=farmTotals(farm_plan),gas=totals.total_gas_usd,pool=1.15*Math.max(row.tvl_usd,500000),poolShare=ticket/(pool+ticket),gross=row.conditional_implied_mcap_usd*share*poolShare,carry=rate*days/365,opportunity=ticket*carry,net=gross-gas-opportunity,hourly=net/totals.total_hours,allocation=row.conditional_implied_mcap_usd*share;let breakeven=null;
    if(carry<=1e-9){if(allocation>gas)breakeven=gas*pool/Math.max(allocation-gas,1e-6);}
    else if(allocation/pool>carry){const linear=carry*pool+gas-allocation,discriminant=linear*linear-4*carry*gas*pool;if(discriminant>=0){const root=(-linear-Math.sqrt(discriminant))/(2*carry);if(Number.isFinite(root)&&root>0)breakeven=Math.ceil(root);}}
    const verdict=net>0&&hourly>=15&&row.token_presence_score>=0.25?"FARM":net>0?"MARGINAL":"SKIP";
    return {...row,...totals,effective_pool_share:poolShare,gross_drop_usd:gross,opportunity_cost_usd:opportunity,net_usd:net,net_per_hour:hourly,breakeven_ticket_usd:breakeven!=null&&breakeven<=50000000?breakeven:null,breakeven_label:breakeven==null?"Unviable":breakeven>50000000?">$50M":"$"+Math.round(breakeven).toLocaleString("en-US"),verdict,farm_plan,farm_steps:farm_plan.map(step=>step.text)};
  });
}
const computeDigest=rows=>digestText(rows.map(row=>`${row.rank}:${row.slug}:${row.implied_mcap_usd}:${Math.round(row.net_per_hour)}`).join("|"));
function runRadar(snapshot,scenario) {
  const active={...DEFAULT_SCENARIO,...scenario},universe=classify(snapshot),value=validateMCap(universe.liveMcap),presence=validatePresence(universe.ranked,universe.liveMcap.concat(universe.liveTicker)),q=value.quantiles;
  const rows=universe.ranked.map(protocol=>{const prediction=value.full.predict(protocol),score=presence.full.predict(protocol),mcap=Math.min(1e14,Math.max(1,Math.round(10**prediction.log10*value.duan))),bound=offset=>Math.max(1,Math.round(10**(prediction.log10+offset)));
    return {rank:0,boot_low:universe.ranked.length,boot_high:1,slug:protocol.slug,name:protocol.name,category:protocol.category,cohort:protocol.cohort,chains:protocol.chains,primary_chain:protocol.chains[0],tvl_usd:protocol.tvl_usd,change_7d:protocol.change_7d,listed_at:protocol.listed_at,age_days:protocol.age_days,is_watchlist:protocol.is_watchlist,conditional_implied_mcap_usd:mcap,token_presence_score:round4(clip(score.prob,0.08,0.92)),implied_mcap_usd:mcap,implied_value_usd:mcap,p10_usd:bound(q.q10),p25_usd:bound(q.q25),p50_usd:bound(q.q50),p75_usd:bound(q.q75),p90_usd:bound(q.q90),attr_a:prediction.contrib.map(round4),attr_b:score.contrib.map(round4)};
  });
  // Ranking and bootstrap uncertainty share the conditional MCap target; presence never scales it.
  for(const model of value.bootModels){const ranked=rows.map((row,index)=>({index,value:10**model.predict(row).log10})).sort((a,b)=>b.value-a.value||order(rows[a.index].slug,rows[b.index].slug));ranked.forEach((item,index)=>{const row=rows[item.index];row.boot_low=Math.min(row.boot_low,index+1);row.boot_high=Math.max(row.boot_high,index+1);});}
  rows.sort((a,b)=>b.conditional_implied_mcap_usd-a.conditional_implied_mcap_usd||b.tvl_usd-a.tvl_usd||order(a.slug,b.slug));rows.forEach((row,index)=>row.rank=index+1);
  const scored=rescoreScenario(rows,active),live_comps=universe.liveMcap.concat(universe.liveTicker).map(row=>({slug:row.slug,name:row.name,symbol:row.symbol,category:row.category,chains:row.chains,tvl_usd:row.tvl_usd,mcap_usd:row.mcap_usd>0?row.mcap_usd:null,change_7d:row.change_7d,listed_at:row.listed_at,age_days:row.age_days,has_mcap:!!(row.mcap_usd>0)})).sort((a,b)=>Number(b.has_mcap)-Number(a.has_mcap)||(b.mcap_usd||0)-(a.mcap_usd||0)||b.tvl_usd-a.tvl_usd||order(a.slug,b.slug));
  return {as_of:snapshot.as_of,source:snapshot.source,floor_usd:snapshot.floor_usd||50000000,scenario:active,audit:universe.audit,stageA:value.metrics,stageB:presence.metrics,conformal:q,rows:scored,live_comps,digest:computeDigest(scored)};
}
scope.RadarModel={DEFAULT_SCENARIO,VERDICT_RULES,BE_DEFINITION,ROUNDING_NOTE,COVERAGE_NOTE,runRadar,rescoreScenario,buildFarmPlan,fnv1aHex:digestText,computeDigest};
})(typeof globalThis!=="undefined"?globalThis:window);
