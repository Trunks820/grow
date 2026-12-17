// Use the same local calendar as the tray and the daily note.
export function reviewSlot(now,timezone=Intl.DateTimeFormat().resolvedOptions().timeZone,schedule={}){
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{
    timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
  }).formatToParts(now).map(part=>[part.type,part.value]));
  const clock=parts.hour+':'+parts.minute;
  const date=`${parts.year}-${parts.month}-${parts.day}`;
  // At resume only the latest window is due. Never replay both after a late start.
  if(clock>=(schedule.evening??'18:00'))return date+'/evening';
  if(clock>=(schedule.morning??'09:00'))return date+'/morning';
  return null;
}

export function reviewTrigger(now,timezone,slots,manual,schedule={}){
  if(manual)return {kind:'manual',slot:null};
  const slot=reviewSlot(now,timezone,schedule);
  return slot&&!slots.includes(slot)?{kind:'scheduled',slot}:null;
}

export function nextWindow(now,schedule){
  const times=[schedule.morning,schedule.evening].map(clock=>{
    const [h,m]=clock.split(':').map(Number);
    const target=new Date(now);
    target.setHours(h,m,0,0);
    if(target<=now)target.setDate(target.getDate()+1);
    return target.getTime();
  });
  return Math.max(100,Math.min(...times)-now.getTime()+100);
}
