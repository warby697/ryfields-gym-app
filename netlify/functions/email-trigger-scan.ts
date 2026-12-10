import { cert,getApps,initializeApp } from 'firebase-admin/app'
import { FieldValue,getFirestore,Timestamp,type DocumentSnapshot,type Firestore,type QueryDocumentSnapshot } from 'firebase-admin/firestore'
import { billingEmail, queueEmail } from '../../functions/lib/shared/emailOutbox.js'
import { formatDate, formatLondon } from '../../functions/lib/shared/joinOffer.js'
import { loadPrices, pounds } from '../../functions/lib/shared/pricing.js'

if(!getApps().length){const projectId=process.env.FIREBASE_ADMIN_PROJECT_ID,clientEmail=process.env.FIREBASE_ADMIN_CLIENT_EMAIL,privateKey=process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g,'\n');initializeApp(projectId&&clientEmail&&privateKey?{credential:cert({projectId,clientEmail,privateKey})}:undefined)}
export const config={schedule:'*/5 * * * *'}
const money=(minor:unknown)=>new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(Number(minor||0)/100)
const when=(value:any)=>value?.toDate?.().toLocaleString('en-GB',{timeZone:'Europe/London',weekday:'long',day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'})||''
const itemName=(id:string)=>({single:'Single class pass',three:'3 class passes',day:'One-day gym pass',plus:'Gym Plus upgrade'} as Record<string,string>)[id]||'shop order'
// A paid drop-in on a cancelled class: tell them, and tell Paul to refund the drop-in.
async function dropInCancelled(db:FirebaseFirestore.Firestore,s:FirebaseFirestore.QueryDocumentSnapshot,b:FirebaseFirestore.QueryDocumentSnapshot){
  const paid=pounds((await loadPrices(db)).dropInMinor),name=String(s.get('nameSnapshot')||'your class'),at=when(s.get('startsAt')),who=String(b.get('memberName')||'A drop-in')
  if(b.get('email'))await queueEmail(db,`class-cancel-${s.id}-${b.id}`,{kind:'urgent_notice',to:String(b.get('email')),firstName:String(b.get('firstName')||'there'),signoff:'Becky',variables:{subject:`Sorry, ${name} on ${at} is cancelled`,message:`We're sorry, ${name} on ${at} has had to be cancelled. Your ${paid} will be refunded to your card in the next few days.\n\nYou'd be very welcome at another class: app.ryfieldsgym.com/home/classes/`}})
  await queueEmail(db,`dropin-cancel-refund-${s.id}-${b.id}`,{kind:'urgent_notice',to:process.env.LEAD_ALERT_EMAIL?.trim()||process.env.ADMIN_EMAIL?.trim()||'ryfieldsgym@gmail.com',firstName:'Paul',signoff:'Ryfields Gym app',variables:{subject:`Refund needed: ${who}, ${name}`,message:`${who} paid ${paid} to drop in to ${name} on ${at}, and the class has been cancelled. They have been told it will be refunded. Please refund the ${paid} in Stripe.\n\nEmail: ${String(b.get('email')||'not given')}\nPhone: ${String(b.get('phone')||'not given')}`}})
  await b.ref.set({cancellationEmail:{status:'sent',sentAt:FieldValue.serverTimestamp()}},{merge:true})
}
// Website joiners: one link that takes them to "choose a password" for the app account made when they paid.
async function passwordLinkFor(db:FirebaseFirestore.Firestore,joinId:string){if(!joinId)return'';const j=await db.collection('joinRequests').doc(joinId).get().catch(()=>null);const t=String(j?.get('token')||'');return t?`https://ryfieldsgym.com/.netlify/functions/join-api?action=password&jr=${encodeURIComponent(joinId)}&t=${encodeURIComponent(t)}`:''}
async function member(db:FirebaseFirestore.Firestore,id:string){const s=await db.collection('members').doc(id).get();return s.exists?s:null}
// One broken source must not silence every other email. Before this guard a
// single failing query rejected the whole scan, so nothing was ever queued.
async function safe<T>(label:string,run:()=>Promise<T>,fallback:T):Promise<T>{
  try{return await run()}catch(error){console.error('email-trigger-scan: '+label+' failed',error);return fallback}
}
// Waitlist promotions used to use a collectionGroup query, which needs a
// COLLECTION_GROUP_ASC index this project's service account cannot deploy — it
// threw FAILED_PRECONDITION on every run. Walk each recent session's own
// bookings subcollection instead (single-field, no index needed).
async function promotedBookings(db:Firestore,cutoff:Timestamp){
  const sessions=await db.collection('classSessions').where('startsAt','>=',Timestamp.fromMillis(Date.now()-36*3600000)).get()
  const docs:QueryDocumentSnapshot[]=[]
  for(const session of sessions.docs){
    const found=await session.ref.collection('bookings').where('promotedAt','>=',cutoff).get()
    docs.push(...found.docs)
  }
  return{docs}
}
export default async()=>{const db=getFirestore(),cutoff=Timestamp.fromMillis(Date.now()-36*3600000);const[promotions,cancelled,changed,statuses,orders,paymentEvents]=await Promise.all([
  safe('waitlist promotions',()=>promotedBookings(db,cutoff),{docs:[] as QueryDocumentSnapshot[]}),safe('cancelled sessions',()=>db.collection('classSessions').where('cancelledAt','>=',cutoff).get(),{docs:[]} as never),safe('changed sessions',()=>db.collection('classSessions').where('memberChangeAt','>=',cutoff).get(),{docs:[]} as never),safe('member statuses',()=>db.collectionGroup('statusHistory').where('effectiveAt','>=',cutoff).get(),{docs:[]} as never),safe('shop orders',()=>db.collection('shopOrders').where('updatedAt','>=',cutoff).get(),{docs:[]} as never),safe('payment events',()=>db.collection('paymentEvents').where('receivedAt','>=',cutoff).get(),{docs:[]} as never)])
 for(const b of promotions.docs){const sessionRef=b.ref.parent.parent;if(!sessionRef)continue;const[s,m]=await Promise.all([sessionRef.get(),member(db,String(b.get('memberId')||b.id))]);if(!s.exists||!m)continue;await queueEmail(db,`waitlist-${sessionRef.id}-${b.id}`,{kind:'waitlist_promoted',to:String(m.get('email')||''),firstName:String(m.get('firstName')||''),signoff:String((s.get('instructorNames')||[])[0]||'Becky'),variables:{className:String(s.get('nameSnapshot')||'your class'),when:when(s.get('startsAt'))}})}
 for(const s of cancelled.docs){const bookings=await s.ref.collection('bookings').where('status','==','cancelled').get();for(const b of bookings.docs){if(['sent','suppressed'].includes(String(b.get('cancellationEmail.status')||'')))continue;if(b.get('dropIn')===true){await dropInCancelled(db,s,b);continue}const m=await member(db,String(b.get('memberId')||b.id));if(!m)continue;await queueEmail(db,`class-cancel-${s.id}-${b.id}`,{kind:'class_cancelled',to:String(m.get('email')||''),firstName:String(m.get('firstName')||''),signoff:String((s.get('instructorNames')||[])[0]||'Becky'),variables:{className:String(s.get('nameSnapshot')||'your class'),when:when(s.get('startsAt')),lowNumbers:['low_numbers','insufficient_bookings'].includes(String(s.get('cancelReason'))),refunded:b.get('usedCredit')===true}})}}
 for(const s of changed.docs){const bookings=await s.ref.collection('bookings').where('status','in',['confirmed','waitlisted']).get();for(const b of bookings.docs){const m=await member(db,String(b.get('memberId')||b.id));if(!m)continue;await queueEmail(db,`class-change-${s.id}-${s.get('memberChangeAt')?.toMillis?.()||0}-${b.id}`,{kind:'class_changed',to:String(m.get('email')||''),firstName:String(m.get('firstName')||''),signoff:String((s.get('instructorNames')||[])[0]||'Becky'),variables:{className:String(s.get('nameSnapshot')||'your class'),when:when(s.get('startsAt')),change:String(s.get('memberChangeSummary')||'Please check the app for the latest details.')}})}}
 for(const h of statuses.docs){const memberRef=h.ref.parent.parent;if(!memberRef)continue;const m=await memberRef.get();if(!m.exists)continue;const to=String(h.get('to')||''),joinedOnline=Boolean(m.get('joinRequestId')),kind=to==='active'?(joinedOnline?'join_welcome':'membership_started'):to==='cancelled'?'membership_cancelled':to==='payment_failed'?'payment_failed':null;if(!kind)continue;await queueEmail(db,`membership-${memberRef.id}-${h.id}`,{kind,to:String(m.get('email')||''),firstName:String(m.get('firstName')||''),variables:{plan:String(m.get('membershipTypeName')||'Ryfields Gym'),...(joinedOnline?{firstPayment:m.get('cardCoverUntil')?formatDate(String(m.get('cardCoverUntil'))):'',passwordLink:await passwordLinkFor(db,String(m.get('joinRequestId')))}:{})},signoff:'Paul & Becky'})}
 async function ticketDetails(db:Firestore,order:QueryDocumentSnapshot,member:DocumentSnapshot){
  const sessionId=String(order.get('eventSessionId')||'')
  const session=sessionId?await db.collection('classSessions').doc(sessionId).get():null
  return{tickets:Number(order.get('quantity')||1),when:session?when(session.get('startsAt')):'',location:String(session?.get('locationSnapshot')||'Ryfields Gym'),memberName:`${member.get('firstName')||''} ${member.get('lastName')||''}`.trim()}
}
  const ddSettled=Date.now()-3*86400000
  // Look rounds tomorrow: a reminder the day before cuts no-shows.
  for(const visit of (await safe('look rounds',()=>db.collection('visitBookings').where('slotAt','>=',Timestamp.fromMillis(Date.now()+18*3600000)).where('slotAt','<=',Timestamp.fromMillis(Date.now()+30*3600000)).get(),{docs:[]} as never)).docs){
    if(visit.get('status')!=='booked')continue
    await queueEmail(db,`visit-reminder-${visit.id}`,{kind:'visit_reminder',to:String(visit.get('email')||''),firstName:String(visit.get('firstName')||''),signoff:'Paul',variables:{when:formatLondon(visit.get('slotAt').toMillis())}})
  }
  for(const person of (await safe('direct debit still to set up',()=>db.collection('members').where('needsDirectDebit','==',true).get(),{docs:[]} as never)).docs){
    const paid=person.get('cardFirstMonthPaidAt')?.toMillis?.()||0
    if(!paid||paid>ddSettled)continue
    // Website joiners are on a card by choice; the app offers them the Direct Debit, and this email's wording is about a paid first month.
    if(person.get('joinRequestId'))continue
    // Cancelled and paused members are not chased for a Direct Debit they no longer need.
    if(!['active','payment_failed'].includes(String(person.get('membershipStatus')||'')))continue
    await queueEmail(db,`finish-dd-${person.id}`,{kind:'finish_direct_debit',to:billingEmail(person),
      firstName:String(person.get('firstName')||''),signoff:'Paul & Becky',variables:{}})
  }
  // Getting a new member through the door in their first fortnight is the whole
  // game: the ones who came twice early are the ones still training now, and 24
  // of the 28 who cancelled in September had never been in once.
  const fortnight=Timestamp.fromMillis(Date.now()-14*86400000)
  for(const person of (await safe('new members',()=>db.collection('members').where('createdAt','>=',fortnight).get(),{docs:[]} as never)).docs){
    const status=String(person.get('membershipStatus')||''),joined=Math.max(person.get('createdAt')?.toMillis?.()||0,person.get('cardFirstMonthPaidAt')?.toMillis?.()||0)
    const age=Date.now()-joined
    if(age<3*86400000)continue
    const beenIn=!(await safe('visits for a new member',()=>db.collection('visits').where('memberId','==',person.id).limit(1).get(),{empty:true} as never)).empty
    if(beenIn)continue
    const to=billingEmail(person),firstName=String(person.get('firstName')||'')
    if(['active','payment_failed'].includes(status)){
      // One at three days, a straighter one at ten. Never both at once.
      if(age>10*86400000)await queueEmail(db,`not-been-yet-${person.id}`,{kind:'not_been_yet',to,firstName,signoff:'Paul & Becky',variables:{}})
      else await queueEmail(db,`first-visit-${person.id}`,{kind:'first_visit_nudge',to,firstName,signoff:'Paul & Becky',variables:{}})
    }else if(status==='none'){
      // An account that never picked a membership was chased by nothing at all.
      const bought=!(await safe('orders for a new account',()=>db.collection('shopOrders').where('memberId','==',person.id).where('status','==','paid').limit(1).get(),{empty:true} as never)).empty
      if(!bought)await queueEmail(db,`unfinished-account-${person.id}`,{kind:'account_unfinished',to,firstName,signoff:'Paul & Becky',variables:{}})
    }
  }
  const joinCutoff=Timestamp.fromMillis(Date.now()-30*86400000)
  const settleWindow=Date.now()-2*86400000
  const spenders=new Set<string>()
  for(const paid of (await safe('paid orders',()=>db.collection('shopOrders').where('status','==','paid').get(),{docs:[]} as never)).docs)
    spenders.add(String(paid.get('memberId')||''))
  for(const payment of (await safe('payments',()=>db.collection('payments').get(),{docs:[]} as never)).docs)
    spenders.add(String(payment.get('memberId')||''))
  const joiners=await safe('unfinished signups',()=>db.collection('members').where('createdAt','>=',joinCutoff).get(),{docs:[]} as never)
  for(const person of joiners.docs){
    const status=String(person.get('membershipStatus')||''),source=String(person.get('source')||'')
    const unfinished=status==='pending_payment'
    void source
    if(!unfinished)continue
    const created=person.get('createdAt')?.toMillis?.()||0
    if(!created||created>settleWindow)continue
    if(Number(person.get('classCredits')||0)>0)continue
    if(spenders.has(person.id))continue
    await queueEmail(db,`finish-signup-${person.id}`,{kind:'finish_signup',to:billingEmail(person),
      firstName:String(person.get('firstName')||''),signoff:'Paul & Becky',variables:{}})
  }
  for(const o of orders.docs){const m=await member(db,String(o.get('memberId')||''));if(!m)continue;const status=String(o.get('status')||''),product=String(o.get('productId')||''),name=String(o.get('productName')||itemName(product)),isTicket=String(o.get('fulfilmentType')||'')==='event_ticket',kind=status==='paid'?(product==='plus'?'membership_upgraded':isTicket?'event_ticket':'shop_receipt'):status.includes('refund')?'shop_refund':null;if(kind)await queueEmail(db,`shop-${o.id}-${status}-${Number(o.get('amountRefundedMinor')||o.get('amountMinor')||0)}`,{kind,to:String(m.get('email')||''),firstName:String(m.get('firstName')||''),variables:{item:name,amount:money(status.includes('refund')?o.get('amountRefundedMinor'):o.get('amountMinor')),...(isTicket?await ticketDetails(db,o,m):{})},signoff:'Paul & Becky'});if(status==='paid'&&o.get('fulfilmentType')==='manual'&&process.env.ADMIN_EMAIL)await queueEmail(db,`shop-staff-${o.id}`,{kind:'shop_staff_order',to:process.env.ADMIN_EMAIL,firstName:'team',variables:{item:name,amount:money(o.get('amountMinor')),memberName:`${m.get('firstName')||''} ${m.get('lastName')||''}`.trim(),memberEmail:String(m.get('email')||''),orderId:o.id},signoff:'Ryfields Gym app'});if(status==='paid'&&o.get('fulfilmentStatus')==='ready')await queueEmail(db,`shop-ready-${o.id}`,{kind:'shop_order_ready',to:String(m.get('email')||''),firstName:String(m.get('firstName')||''),variables:{item:name},signoff:'Paul & Becky'})}
 for(const e of paymentEvents.docs){if(e.get('provider')!=='gocardless'||!e.get('memberId'))continue;const action=String(e.get('action')||''),resource=String(e.get('resourceType')||'');if(!(['failed','charged_back','cancelled','expired'].includes(action)))continue;const m=await member(db,String(e.get('memberId')));if(!m)continue;await queueEmail(db,`gocardless-${e.id}`,{kind:resource==='payments'?'payment_failed':'direct_debit_problem',to:billingEmail(m),firstName:String(m.get('firstName')||''),signoff:'Paul & Becky',variables:{}})}
 return new Response(null,{status:204})}
