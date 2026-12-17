import {requestText} from '../project-scope.mjs';

// Completion words can describe only one of several steps. An explicit
// blocker, failed check or outstanding hand-off always takes precedence.
function unfinished(answer){
  const partial=/还差|还剩|剩余工作|剩下|尚未|暂未|部分完成|只完成|只做了|没做完|还没|还未|还需|仍需|还要|接下来需要|下一步必须|是否继续/;
  const failure=/(?:未|没有|没能|无法|不能)(?:完成|解决|继续|处理|确认|判断|实现|修复|运行|执行|能|通过|实际|做|跑|测试|验证|实测)|(?:测试|编译|构建|回归)失败|阻塞/;
  const pending=/待(?:我|你|您|本人|用户|测试人员)?(?:验收|确认|测试|验证|核对|联调|回归|处理|执行|修复|补)|待你|待您|有待|需要(?:你|您|补充|提供)|请(?:你|您|帮忙)?(?:先|再|来)?(?:确认|测试|验证|验收|提供|补充|授权|选择)/;
  return partial.test(answer)||failure.test(answer)||pending.test(answer)||!!blocker(answer);
}

export function confirmsResult(ask){
  return /^(?:好[的嘞]?[，, ]*)?(?:我)?(?:已经|已)?(?:(?:测过了|测完了|验收完了)[，, 。]*(?:搞定了|没问题了?|可以了)|验收通过|验证通过|测试通过|验收完了|问题解决了|可以了|搞定了|没问题了)[，, 。！!]*(?:没问题了?|可以了|搞定了|谢谢|辛苦了)?[。！!]*$/.test(ask);
}

// "Please test it" assigns work to the assistant. "I'll test it" reserves
// a personal check. Only the latter can give a review priority on its own.
export function personalReview(text){
  return String(text).split(/[，。；！,;!\n]/).some(part=>
    !/不用|不必|无需|暂不|不要|不需要|不用我|不想|取消|已经|通过|[?？]/.test(part)&&
      !/(?:帮|替|为)我(?:验收|验证|测试|核对|确认|复核)|验收(?:标准|口径|条件|流程)/.test(part)&&
      /(?:我|本人)(?:自己|亲自|这边|明天|稍后|再|会|来|负责|需要|要|手动|先){0,4}(?:验收|复验|验证|实测|测试|测一下|核对|确认|复核|拍板)|\bi(?:'ll| will) (?:test|review|verify|approve)\b/i.test(part));
}

// A viewer limitation is not a failed deliverable. Only pair a concrete
// request with an outstanding check of the same kind in that conversation.
const checks=[
  [/点击|交互|按钮|播放控件|页面操作/, '页面交互'],
  [/回归/, '回归测试'],[/单元测试|单测/, '单元测试'],
  [/导出/, '导出功能'],[/导入/, '导入功能'],[/接口/, '接口'],
  [/数据|数字|统计口径/, '数据'],[/编译|构建|打包/, '构建']
];
const checkIntent=/(?:实测|实际点击|跑通|回归测试|单元测试|单测)|(?:验证|测试|验收)(?!码|标准|数据集|环境|口径|条件|计划|人员|用例|报告|清单|规则|阶段|结果)/;
const explicitCheck=/(?:请|需要|务必|必须|记得|并|再|先|要|帮我|完成后).{0,12}(?:测试|验证|验收|实测|跑通)|实际点击|实测|(?:测试|验证|验收)(?:完|后|一下)|^(?:验证|测试|跑通|回归|单测)/;
const skipCheck=/不用测|免测|(?:无需|不用|不要|不必|不要求|暂不).{0,12}(?:验收|验证|测试|实测|点击)/;
const missed=/(?:未能|没能|无法|还没|未|没有).{0,18}(?:验证|点击|实测|测试|回归|运行)|(?:验证|测试|回归)失败/;
const viewerLimitation=line=>missed.test(line)&&checks[0][0].test(line)&&!/失败|故障|报错|异常|无法播放|无法使用/.test(line);

export function requiredCheck(requests,answer){
  if(!missed.test(answer))return '';
  const instructions=requests.flatMap(s=>s.split(/[。；！\n]/))
    .map(s=>s.replace(/测试数据|验收口径|测试环境/g,'').trim());
  const target=instructions.findLast(s=>skipCheck.test(s)||personalReview(s)||
    (!/[?？]/.test(s)&&checkIntent.test(s)&&explicitCheck.test(s)));
  if(!target||personalReview(target)||skipCheck.test(target))return '';
  for(const line of answer.split(/[。；！\n]/)){
    if(!missed.test(line))continue;
    const kind=checks.find(([pattern])=>pattern.test(line));
    if(kind){
      if(!kind[0].test(target))continue;
      if(viewerLimitation(line)&&!/(?:点击|交互|按钮|播放|页面).{0,10}(?:测试|实测|验证|跑通|验收)|(?:验证|测试|实测|跑通).{0,10}(?:点击|交互|按钮|播放|页面)|实际点击/.test(target))continue;
      return '按要求验证'+kind[1];
    }
    if(/实测|测试完|验证完|验收完|跑通|测试后|验证后/.test(target))return '按要求完成实测';
  }
  return '';
}

export const missingCheck=(ask,answer)=>!!requiredCheck([ask],answer);

// A result in a conversation is distinct from personal acceptance. Derive it
// from the current turn, so a subsequent request can start work again.
export function deliveryLabel(members,state,review){
  if(!members.length||members.some(t=>t.user_override||t.paused_actions.length||t.stage!=='needs_work'))return '';
  const outcomes=[];
  for(const task of members)for(const key of task.sources){
    const source=state.sources[key];
    if(source?.coverage.status!=='available')return '';
    const events=source.events.filter(e=>e.period==='in_window'&&e.phase!=='commentary'&&Date.parse(e.timestamp)>(task.since||0));
    const user=events.findLast(e=>e.role==='user');
    if(!user)return '';
    const ask=requestText(user.text).trim();
    if(!ask)return '';
    if(confirmsResult(ask)){
      outcomes.push('对话已确认');continue;
    }
    const last=events.at(-1);
    if(last?.role!=='assistant'||Date.parse(last.timestamp)<Date.parse(user.timestamp))return '';
    const answer=last.text.replace(/```[\s\S]*?(?:```|$)/g,'').replace(/[*_#]/g,'').trim();
    const changes=/(?:修复|实现|改动|修改|开发|重构|部署|执行|提交|推送|跑一下|改一下|补上|写入|落地|继续做)/.test(ask)&&
      !/(?:不|别|先不|不要|暂不)(?:用|要|再)?(?:修改|改|动|执行|开发|写|实现|提交)/.test(ask);
    const finding=/排查|查一下|分析|原因|定位|怎么回事|为什么|啥问题|什么问题/.test(ask);
    const question=/如何|怎么|什么|解释|请问|帮我看看|弄清|说明一下|对比|建议|[?？]$/.test(ask);
    // A read-only investigation can be complete without a patch or test run.
    const explain=!changes&&(finding||question)&&!/验证|测试|复现|实测|回归/.test(ask);
    const pendingText=explain?answer.replace(/(?:没有|未)(?:实际)?(?:执行|运行|跑)?(?:单元|自动化|回归)?测试/g,''):answer;
    if(!answer||personalReview(ask)||missingCheck(ask,answer))return '';
    if(review?.state==='in_progress'&&review.basis)return '';
    if(review?.state==='delivered'){
      outcomes.push(review.kind==='question'?'已答复':'助手已交付');continue;
    }
    const progress=pendingText.split(/[。；，\n]/).filter(line=>!viewerLimitation(line)).join('。');
    if(unfinished(progress)||
       /待(?:我|本人|你|用户)?(?:验收|复验)|我来(?:测|验收)|等我(?:确认|验证)/.test(ask))return '';
    const delivered=/已(?:经)?(?:完成|更新|修复|修改|整理|写|生成|处理|改|补|输出|导出|保存|实现|提交|推送|执行|创建|添加|放在|放到|落地|同步)/.test(answer)||
      /已(?:经)?(?:把|按|将|在).{1,64}(?:完|改|写|生成|更新|实现|保存|放|处理|提交|补|加|修|输出|落地|整理)/.test(answer)||
      /(?:修复|处理|完成|整理|改|写|做|生成|补|打包|提交|导出|更新)(?:好|完)?了|搞定/.test(answer);
    if(!changes&&finding&&/(?:原因|结论|定位|查到|问题出在|根因|排查结果|确认了|关键点)/.test(answer))outcomes.push('排查已答复');
    else if(explain&&question&&answer.length>=24&&!/[?？]$/.test(answer))outcomes.push('已答复');
    else if(delivered)outcomes.push('助手已交付');
    else if(review?.kind==='question')outcomes.push('已答复');
    else return '';
  }
  if(!outcomes.length)return '';
  return new Set(outcomes).size===1?outcomes[0]:'对话已收尾';
}

// A display decision only. Never change progress, acceptance or the user's pauses.
function latestDecision(task, state) {
  let at = 0, text = '';
  for (const ref of task.evidence || []) {
    if (ref.kind !== 'user_decision' || !ref.quote) continue;
    const event = state.sources[ref.source]?.events.find(e=>e.key === ref.event_key);
    if (event?.role !== 'user' || !event.text.includes(ref.quote)) continue;
    if (Date.parse(event.timestamp) > at) {
      at = Date.parse(event.timestamp);
      text = ref.quote;
    }
  }
  const manual = task.user_override;
  if (manual?.note && Date.parse(manual.at) >= at) return {text:manual.note, at:Date.parse(manual.at)};
  return {text,at};
}

export function blocker(value) {
  const text=value.split(/[，。；！\n]/).filter(line=>
    !/[?？]|(?:不用|无需|不必|不再|无需再|不用再|不需要|不要|无须)(?:继续)?等|(?:反馈|测试|联调|权限|环境)(?:现已|已经|已)(?:完成|收到|通过|开通|恢复|就绪|可用)/.test(line)).join('。');
  if (/(?:缺少|缺失|缺乏|没有|未开通|等待|等|待)[^。；，\n]{0,6}权限|权限(?:不足|未开通)/.test(text)) return '等权限开通';
  if (/(?:数据库|正式库|测试库)[^。；，\n]{0,8}(?:缺少|缺表|缺字段)|缺(?:少|失)?(?:相关|所需)?(?:表结构|表字段|字段)/.test(text))
    return '等数据库表和字段就绪';
  if (/(?:缺少|缺乏|未具备|不具备|尚无|等待|等|待)(?:测试|验证|联调|验收)?环境|环境(?:仍|尚)?(?:不具备|未就绪|不可用)/.test(text))
    return '等环境就绪';
  if (/(?:等待|等|待)业务方?(?:复验|验收|验证|复测)/.test(text)) return '等业务复验';
  if (/(?:等待|等|待)(?:测试|验收|复验)(?:人员|同学|团队|部门|组|方|结果|排期|安排|反馈)|(?:等待|等|待)(?:安排|下一轮)(?:测试|复测|验收)|测试时再/.test(text)) return '等测试安排';
  if (/(?:等待|等|待)(?:安排|前端|后端|对方)?联调|联调时再/.test(text)) return '等联调';
  if (/(?:等待|等|待)(?:部署|发版|上线)|(?:部署|发版|上线)后(?:再|仍需|方可|才能)/.test(text)) return '等部署或发版';
  if (/(?:等待|等|待)(?:业务方?|客户|产品|前端|后端|对方|他人|负责人|用户|同事)?的?(?:反馈|回复|答复)|(?:等待|等|待)(?:业务方?|客户|产品|前端|后端|对方|他人|负责人|同事)(?:处理|确认|给出|提供|完成|验收|开通|联调)/.test(text)) return '等对方反馈';
  return '';
}

export function availability(task, state) {
  const action = ['implemented','pending_acceptance'].includes(task.stage)||task.review_state==='needs_my_review' ? 'acceptance' : 'implementation';
  const focus_paused = task.paused_actions.includes(action);
  const result = (wait_reason, blocked = false) => ({focus_paused, wait_reason, blocked});
  if (['completed','answered','cancelled'].includes(task.stage)) return result('');
  if (focus_paused) return result(action === 'acceptance' ? '验收已暂停' : '实现已暂停');
  const {text:decision,at} = latestDecision(task, state);
  const summary = task.summary || '';
  const condition = blocker(summary);
  const deferred = blocker(decision);
  const requested = new Date(at).toDateString() === new Date().toDateString() &&
    !/[?？]|你|先不|不用|暂不|还没|不能|不可以|不要|等到|已完成|已通过|明天/.test(decision) &&
    /(?:现在|今天|开始|可以|恢复|继续|我来|我去)[^。；，\n]{0,6}(?:验收|验证|复验|实测|测试|交接|交付|移交|联调)/.test(decision);
  if (condition) return result(condition, true);
  if (deferred) return result(deferred, true);
  if (/^(?:算了[，, ]*)?(?:先不搞|先放一放|暂缓|先搁置|先暂停)[。！! ]*$/.test(decision.trim()))
    return result('等恢复安排', true);

  // A conversation without a supported action is a record, not a pending task.
  if (task.local_clue && !task.user_override&&task.stage==='needs_work') return {...result(''),record_only:true};
  if (requested) return result('');
  if (task.stage==='implemented')return {...result(''),implemented_only:true};

  return result('');
}
