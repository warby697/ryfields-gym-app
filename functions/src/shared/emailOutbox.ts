import { FieldValue,type Firestore } from 'firebase-admin/firestore'

export type TransactionalEmailKind='class_cancelled'|'class_changed'|'waitlist_promoted'|'membership_started'|'membership_upgraded'|'membership_cancelled'|'membership_paused'|'finish_direct_debit'|'payment_failed'|'card_payment_failed'|'shop_receipt'|'event_ticket'|'finish_signup'|'first_visit_nudge'|'not_been_yet'|'account_unfinished'|'shop_staff_order'|'shop_order_ready'|'shop_refund'|'direct_debit_problem'|'urgent_notice'|'trial_started'|'trial_ending'|'trial_ended'|'join_welcome'|'visit_booked'|'drop_in_booked'|'visit_reminder'|'gone_quiet'|'visit_milestone'|'month_one_checkin'|'family_welcome'|'family_payer_left'

type Billable = { get(field: string): unknown }
export function billingEmail(member: Billable): string {
  const own = String(member.get('email') || '')
  if (!member.get('linkedAdultMemberId')) return own
  return String(member.get('guardianEmail') || own)
}

export async function queueEmail(db:Firestore,id:string,input:{kind:TransactionalEmailKind;to:string;firstName?:string;variables?:Record<string,string|number|boolean|null>;signoff?:string}){
  if(!input.to)return
  await db.collection('emailOutbox').doc(id.replace(/[^a-zA-Z0-9_-]/g,'_')).create({...input,to:input.to.toLowerCase(),status:'queued',attempts:0,createdAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()}).catch(error=>{const code=String((error as{code?:number|string}).code||'');if(code!=='6'&&!code.includes('already-exists'))throw error})
}
