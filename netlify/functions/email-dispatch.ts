import { cert,getApps,initializeApp } from 'firebase-admin/app'
import { FieldValue,getFirestore,Timestamp } from 'firebase-admin/firestore'

if(!getApps().length){const projectId=process.env.FIREBASE_ADMIN_PROJECT_ID,clientEmail=process.env.FIREBASE_ADMIN_CLIENT_EMAIL,privateKey=process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g,'\n');initializeApp(projectId&&clientEmail&&privateKey?{credential:cert({projectId,clientEmail,privateKey})}:undefined)}
export const config={schedule:'* * * * *'}
const esc=(v:string)=>v.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]!))
function content(kind:string,firstName:string,v:Record<string,string|number|boolean|null>,signoff:string){const hi=`Hi ${firstName||'there'},`,when=String(v.when||''),name=String(v.className||'your class'),amount=String(v.amount||'');switch(kind){
case'trial_started':return{subject:'Your free week at Ryfields Gym has started',body:`${hi}

Welcome to Ryfields Gym. Your free week runs until ${String(v.endsOn||'next week')}, with no payment and nothing to set up.

Come in any day and use everything. One class is included too, and you can book it in the app. If it is your first visit, ask for a quick look round and we will show you where everything is.

If you like it, you can join from the app whenever you are ready. There is no rush and no pressure.

${v.link?`Open the app: ${String(v.link)}

`:''}${signoff}`}
case'trial_ending':return{subject:'Your free week ends soon',body:`${hi}

Just a quick note to say your free week ends on ${String(v.endsOn||'soon')}.

If you have enjoyed it and would like to carry on, joining takes a couple of minutes in the app. Choose Gym membership, and you are straight back to training.

If it is not for you, no problem at all. And if there is anything we could do better, just reply and tell us.

${v.link?`Open the app: ${String(v.link)}

`:''}${signoff}`}
case'trial_ended':return{subject:'How was your free week?',body:`${hi}

Your free week at Ryfields Gym has finished, and we hope you enjoyed it.

If you would like to carry on, you can join in the app in a couple of minutes. Choose Gym membership and you can train again straight away.

If you decided it is not for you, thank you for trying us. We would really like to hear what we could do better, so just reply to this email.

${v.link?`Open the app: ${String(v.link)}

`:''}${signoff}`}
case'class_cancelled':return{subject:`We’re sorry — ${name} has been cancelled`,body:`${hi}\n\nWe’re really sorry to let you down, but ${name}${when?` on ${when}`:''} has been cancelled. ${v.lowNumbers?'There aren’t quite enough people booked to create the atmosphere and energy we want from the session.':''}\n\n${v.refunded?'Any class credit used has already been returned to your account.':'No class credit was affected.'}\n\nPlease check the app for your latest bookings.\n\n${signoff}`}
case'class_changed':return{subject:`A change to your ${name} booking`,body:`${hi}\n\nThere has been an important change to ${name}${when?` on ${when}`:''}.\n\n${String(v.change||'Please open the app to see the latest class details.')}\n\n${signoff}`}
case'waitlist_promoted':return{subject:`You’re in — a place has opened on ${name}`,body:`${hi}\n\nGood news — a place has opened up and you’re now booked onto ${name}${when?` on ${when}`:''}.\n\nYou’ll find the confirmed booking in the app.\n\n${signoff}`}
case'membership_started':return{subject:'Welcome to your Ryfields Gym membership',body:`${hi}\n\nYour ${String(v.plan||'Ryfields Gym')} membership is now active and your first month is paid, so you can train today. Everything you need is in the app.

There is one job left: setting up your Direct Debit takes about a minute on your home screen, and it takes over automatically when this month is up.\n\n${signoff}`}
case'membership_upgraded':return{subject:'You’re officially Gym Plus',body:`${hi}\n\nYour Gym Plus upgrade is complete. You keep unlimited gym access and all classes are now included.\n\n${amount?`Your pro-rata payment was ${amount}.\n\n`:''}${signoff}`}
case'finish_direct_debit':return{subject:'One quick job: your Ryfields Direct Debit',body:`${hi}\n\nYour membership is up and running and your first month is paid, so you are all set to train.\n\nThere is just one thing left. Setting up your Direct Debit takes about a minute in the app, and it will take over automatically when your paid month is up.\n\nIf you would rather not, that is absolutely fine. Your card will simply be charged again on the same date each month instead.\n\nOpen the app at app.ryfieldsgym.com and the button is right there on your home screen.\n\n${signoff}`}
case'membership_paused':return{subject:'Your Ryfields membership is paused',body:`${hi}\n\nJust to confirm, we have paused your membership as agreed. Nothing will be taken from your account while it is paused, and there is no end date on it, so there is no rush at all.\n\nWhen you are ready to come back, simply turn up and scan in at the door like you always did. Your membership picks up again from that moment. No forms, no phone calls, and absolutely no lecture about where you have been.\n\nIf anything changes in the meantime, or you would rather stop altogether, just let us know and we will sort it.\n\nLooking forward to seeing you when we see you.\n\n${signoff}`}
case'membership_cancelled':return{subject:'That’s you cancelled. We’ll leave the light on.',body:`${hi}\n\nWell, this is a sad day for us and a slightly richer one for you. Your Ryfields Gym membership is now cancelled and your payments have been stopped, so nothing else will leave your account.\n\nNo hard feelings at all. Gyms are a bit like relationships. Sometimes you need a break, and sometimes you come strolling back in January with new trainers and a fresh sense of optimism. Either way, we will be here with the weights racked and the kettle on.\n\nYour account stays exactly as it is, so if you ever fancy picking up where you left off, just have a word with us and we will get you going again in a couple of minutes.\n\nAnd if this is news to you and you did not want to cancel, tell us and we will sort it out straight away.\n\nThanks for training with us. Mind how you go.\n\n${signoff}`}
case'card_payment_failed':{const link=String(v.fixUrl||'');return{subject:'Your Ryfields Gym payment didn’t go through',body:`${hi}

Your card payment${amount?` of ${amount}`:''} didn’t go through. Usually that just means the card has expired or been replaced.

You can put a new card on here. It takes a minute and you don’t need to log in:
${link}

That link opens our card provider Stripe’s own secure page rather than the Ryfields app, because your card details go straight to them and never touch us.

Nothing changes with your membership in the meantime, so come in and train as normal.

${signoff}`}}
case'payment_failed':return{subject:'Your Ryfields Gym payment didn’t go through',body:`${hi}\n\nJust so you know, your membership payment${amount?` of ${amount}`:''} didn’t go through this time.\n\nThere’s nothing you need to do. Your bank will try again automatically in a few days and that usually sorts it. Your membership carries on as normal in the meantime, so come in and train as usual.\n\nIf you’ve changed banks recently, or you’d rather sort it another way, just give us a shout and we’ll help.\n\n${signoff}`}
case'direct_debit_problem':return{subject:'There’s a problem with your Ryfields Gym Direct Debit',body:`${hi}\n\nYour Direct Debit instruction with us needs setting up again. That usually happens when a bank account has been closed or the instruction has been cancelled.\n\nYour membership is still active, so nothing changes for now. Pop in and see us, or reply to this email, and we’ll get it sorted in a couple of minutes.\n\n${signoff}`}
case'shop_receipt':return{subject:`Payment received — ${String(v.item||'Ryfields Gym shop')}`,body:`${hi}\n\nThanks — we’ve received your ${amount||''} payment for ${String(v.item||'your shop order')}. Your purchase is now shown in the app.\n\n${signoff}`}
case'shop_staff_order':return{subject:`New shop order — ${String(v.item||'product')}`,body:`Hi Paul & Becky\n\n${String(v.memberName||'A member')} has paid ${amount||''} for ${String(v.item||'a physical product')}.\n\nMember email: ${String(v.memberEmail||'Not recorded')}\nOrder reference: ${String(v.orderId||'Not recorded')}\n\nThis order needs handing over to the member.\n\n${signoff}`}
case'shop_order_ready':return{subject:`Your ${String(v.item||'Ryfields Gym order')} is ready!`,body:`${hi}\n\nGood news — your ${String(v.item||'shop order')} is ready for you at Ryfields Gym. Just ask us when you’re next in.\n\n${signoff}`}
case'event_ticket':{const count=Number(v.tickets||1),eventName=String(v.item||'our event')
  return{subject:`Your ${count>1?`${count} tickets`:'ticket'} for ${eventName}`,body:`${hi}

You're all booked in for ${eventName} — we can't wait to see you there.

WHEN: ${String(v.when||'See the app for timings')}
WHERE: ${String(v.location||'Ryfields Gym')}
TICKETS: ${count} ${count>1?'tickets':'ticket'} in the name of ${String(v.memberName||'you')}
${amount?`PAID: ${amount}
`:''}
Just give your name on arrival and we'll check you off the list — there's no need to print anything.

${signoff}`}}
case'first_visit_nudge':return{subject:'Fancy getting started this week?',body:`${hi}\n\nYour membership is up and running but we have not seen you scan in yet.\n\nOne thing first: all we can see is who has scanned in at the door. If you have been coming in and just not scanning, that is absolutely fine, but let us know so we stop nudging you.\n\nIf you have not been in yet, here is everything you need in one go.\n\nWe are open every day from 6am to 8pm. Scan the code at the door with the app and you are in. No need to book the gym, just turn up.\n\nIf you would rather have company for your first one, the class timetable is in the app and you can book straight from it. And if you want a hand working out where to start, say the word and we will show you round the kit properly.\n\nOne tip from us: pick a day and a time now and put it in your phone. The members who get that first session in the diary are the ones still here months later.\n\n${signoff}`}
case'not_been_yet':return{subject:'Everything alright?',body:`${hi}\n\nWe still have not seen you scan in, and we would rather ask than leave you paying for something you are not using.\n\nOne thing first: all we can see is who has scanned in at the door. If you have been coming in and just not scanning, that is absolutely fine, but let us know so we stop nudging you.\n\nIf something is putting you off, tell us and we will sort it. Not knowing where to start, not fancying it on your own, the place being busy at the wrong times, whatever it is, we have heard it before and it is usually easily fixed.\n\nIf the timing is just wrong at the moment, we can pause your membership instead. Nothing gets collected while it is paused and you pick it up again whenever you are ready. Just reply and ask.\n\nNo hard sell either way. We would just like to see you.\n\n${signoff}`}
case'account_unfinished':return{subject:'Did you still want to join?',body:`${hi}\n\nYou set an account up with us but never got as far as choosing a membership, so nothing is set up and nothing has been charged.\n\nIf you still fancy it, open the app at app.ryfieldsgym.com, sign in with this email address and pick a membership. Your first month goes on your card and you can train the same day, then it moves onto a Direct Debit from the month after.\n\nIf you have changed your mind, no problem at all, and you can still buy a day pass whenever you fancy a one off.\n\n${signoff}`}
case'finish_signup':return{subject:'Your Ryfields membership is still waiting for you',body:`${hi}

You set up an account with us, but we never got your membership finished off. Everything is ready when you are.

Sign in at app.ryfieldsgym.com with this email address and you can pay your first month by card in a couple of minutes. That activates your membership there and then, and your Direct Debit takes over from next month. Forgotten your password? Tap Forgot password and we will send you a reset.

If you would rather sort it in person, or you have changed your mind, just let us know either way.

${signoff}`}
case'shop_refund':return{subject:'Your Ryfields Gym shop refund',body:`${hi}\n\nA refund of ${amount||'your payment'} has been processed for ${String(v.item||'your shop order')}. Your bank may take a few working days to display it.\n\n${signoff}`}
case'join_welcome':return{subject:'You are in. Welcome to Ryfields Gym.',body:`${hi}

Welcome to Ryfields Gym. Your ${String(v.plan||'membership')} is live, so you can start training today.

${v.firstPayment?`Your card is billed for your membership from ${String(v.firstPayment)}. Nothing more to pay before then.

`:''}How to get in:
${v.passwordLink?`1. Your app account is ready. On your phone, tap here and choose a password: ${String(v.passwordLink)}`:`1. On your phone, go to app.ryfieldsgym.com and sign in with this same email address.`}
2. Add it to your home screen.
3. At the door, scan the code with the app. That is it.

We are open 6am to 8pm every day. Becky’s classes are in the app and you can book straight from it.

Our one tip: put your first two sessions in your phone now. The people who come twice in their first fortnight are the ones still training with us a year later.

Any questions, just reply.

${signoff}`}
case'family_welcome':return{subject:`${String(v.addedBy||'Your family')} has added you to Ryfields Gym`,body:`${hi}

${String(v.addedBy||'Someone you live with')} has added you to their Ryfields Gym membership, so you can start training today. The gym is open 6am to 8pm every day, and one of Becky's classes a week is included.

How to get in:
1. Your app account is ready. On your phone, tap here and choose a password: ${String(v.passwordLink||'https://app.ryfieldsgym.com/login')}
2. Answer the quick health questions in the app.
3. At the door, point your phone camera at the code on the screen and tap the link. That is it.

Any questions, just reply.

${signoff}`}
case'family_payer_left':return{subject:'About your Ryfields Gym family membership',body:`${hi}

${String(v.payerName||'The member')} your family membership sits under has cancelled, so your family membership ends on ${String(v.endsOn||'the last day already paid for')}. Nothing more will be taken for it.

Want to keep training? Take your own membership in the app before then and carry straight on: ${String(v.appLink||'https://app.ryfieldsgym.com/')}

Any questions, just reply.

${signoff}`}
case'drop_in_booked':return{subject:`You're booked:${String(v.className||'your class')}, ${String(v.when||'')}`,body:`${hi}

You're booked on ${String(v.className||'the class')} on ${String(v.when||'the day you picked')}. Your ${String(v.paid||'payment')} is paid, so just turn up.

Where: ${String(v.location||'Ryfields Gym')}, Ryfields Village, Orford, Warrington WA2 7GB.
Bring: a bottle of water and trainers. Get there 5 minutes early and say hello, and tell us about any injuries so we can work around them.

Can't make it? Reply to this email or ring 07868 306736.

Enjoy it. If you want to come back every week, memberships start at ${String(v.gymFrom||'a low monthly price')} a month with a class a week included: ${String(v.join||'app.ryfieldsgym.com/join')}

${signoff}`}
case'visit_booked':return{subject:`See you ${String(v.when||'soon')}`,body:`${hi}

You are booked in for a look round at Ryfields Gym on ${String(v.when||'the time you picked')}.

Where: Ryfields Gym, Ryfields Village, Orford, Warrington WA2 7GB. Come in normal clothes, it takes about 15 minutes and there is no hard sell.

If you need to change it, just reply to this email or ring 07868 306736.

And if you decide before then that you want to start, you can join here: ${String(v.link||'app.ryfieldsgym.com/join')}

${signoff}`}
case'visit_reminder':return{subject:'Your look round is tomorrow',body:`${hi}

Just a reminder that you are coming for a look round at Ryfields Gym on ${String(v.when||'tomorrow')}.

Ryfields Village, Orford, Warrington WA2 7GB. Can't make it? Just reply and we will find another time.

${signoff}`}
case'gone_quiet':return{subject:'Everything alright?',body:`${hi}

We have not seen you scan in for a couple of weeks, so just checking in. No telling off, life gets busy.

If something has got in the way, like the times, an injury, or not knowing what to do next, reply and tell us. We are good at sorting those.

If you fancy some company to get going again, Becky’s classes are in the app and a class is the easiest way back in.

And if you have been coming in and just not scanning, ignore us completely.

${signoff}`}
case'visit_milestone':return{subject:`That’s ${String(v.visits||'lots of')} visits!`,body:`${hi}

You have just clocked up ${String(v.visits||'a lot of')} visits to Ryfields Gym. That is properly good going, and most people never get there.

Keep doing what you are doing. If you want a fresh plan or a new challenge, just ask.

${signoff}`}
case'month_one_checkin':return{subject:'One month in. How’s it going?',body:`${hi}

You have been with us a month now, so we wanted to ask: how is it going?

Is there anything you are not sure how to use, a class time that does not suit, or a goal you want a hand with? Just reply. It comes straight to us.

${signoff}`}
default:return{subject:String(v.subject||'Important update from Ryfields Gym'),body:`${hi}\n\n${String(v.message||'Please open the Ryfields Gym app for an important update.')}\n\n${signoff}`}}}
function html(text:string){return`<!doctype html><html><body style="margin:0;background:#f4f6ef;font-family:Arial,sans-serif;color:#263019"><div style="max-width:580px;margin:auto;padding:30px 18px"><div style="background:#fff;border-radius:18px;border-top:6px solid #8cab45;padding:30px"><strong style="letter-spacing:.12em;color:#6f873c">RYFIELDS GYM</strong>${text.split('\n\n').map(p=>`<p style="line-height:1.65;margin:0 0 14px">${esc(p).replace(/\n/g,"<br>")}</p>`).join('')}</div></div></body></html>`}
export default async()=>{
  const apiKey=process.env.RESEND_API_KEY,from=process.env.RESEND_FROM,replyTo=process.env.RESEND_REPLY_TO||'ryfieldsgym@gmail.com'
  if(!apiKey||!from)return new Response('Email not configured',{status:503})
  const db=getFirestore(),now=Date.now(),leaseUntil=Timestamp.fromMillis(now+5*60_000)
  const [queued,sending]=await Promise.all([
    db.collection('emailOutbox').where('status','==','queued').limit(50).get(),
    db.collection('emailOutbox').where('status','==','sending').limit(50).get(),
  ])
  const candidates=[...queued.docs,...sending.docs.filter(item=>item.get('leaseUntil')?.toMillis?.()<=now)].slice(0,50)
  for(const item of candidates){
    const claimed=await db.runTransaction(async transaction=>{
      const fresh=await transaction.get(item.ref)
      if(!fresh.exists)return null
      const d=fresh.data()!,status=String(d.status||'queued'),activeLease=d.leaseUntil?.toMillis?.()>Date.now()
      if(status==='sent'||status==='failed'||(status==='sending'&&activeLease)||d.nextAttemptAt?.toMillis?.()>Date.now())return null
      const attempts=Number(d.attempts||0)+1
      transaction.update(item.ref,{status:'sending',attempts,leaseUntil,updatedAt:FieldValue.serverTimestamp()})
      return{...d,attempts}
    })
    if(!claimed)continue
    // A one-off designed email (e.g. the rejoin campaign): subject, html and text are stored on the
    // outbox item itself, and it may send from another ryfieldsgym.com address such as paul@.
    const campaign=claimed.kind==='campaign'&&typeof claimed.html==='string'&&typeof claimed.subject==='string'
    const sender=campaign&&/^[^<>]*<[a-z0-9._-]+@ryfieldsgym\.com>$/i.test(String(claimed.from||''))?String(claimed.from):from
    const replyAddress=campaign&&/^[a-z0-9._-]+@ryfieldsgym\.com$/i.test(String(claimed.replyTo||''))?String(claimed.replyTo):replyTo
    const {subject,body}=campaign?{subject:String(claimed.subject),body:String(claimed.text||'')}:content(String(claimed.kind),String(claimed.firstName||'there'),claimed.variables||{},String(claimed.signoff||'Paul & Becky'))
    try{
      const payload:Record<string,unknown>={from:sender,reply_to:replyAddress,to:[claimed.to],subject,text:body,html:campaign?String(claimed.html):html(body)}
      if(campaign)payload.headers={'List-Unsubscribe':`<mailto:${replyAddress}?subject=stop>`}
      const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json','Idempotency-Key':`outbox/${item.id}`},body:JSON.stringify(payload)})
      if(!response.ok)throw new Error(`Resend ${response.status}: ${await response.text()}`)
      const result=await response.json() as{id:string}
      await item.ref.update({status:'sent',leaseUntil:FieldValue.delete(),providerMessageId:result.id,sentAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()})
    }catch(error){
      await item.ref.update({status:claimed.attempts>=5?'failed':'queued',leaseUntil:FieldValue.delete(),lastError:error instanceof Error?error.message:'Unknown error',nextAttemptAt:Timestamp.fromMillis(Date.now()+Math.min(3_600_000,claimed.attempts*300_000)),updatedAt:FieldValue.serverTimestamp()})
    }
  }
  return new Response(null,{status:204})
}
