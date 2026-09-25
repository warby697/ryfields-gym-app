// Publishes Paul's first blog article. Safe to re-run: it overwrites the same
// document rather than adding another.
//
//   node scripts/seed-article-glp1.mjs
import { cert, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { readFileSync } from 'node:fs'

initializeApp({ credential: cert(JSON.parse(readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'))) })
const db = getFirestore()

const h2 = text => ({ t: 'h2', text }), h3 = text => ({ t: 'h3', text }), p = text => ({ t: 'p', text })

const blocks = [
  p('Weight loss injections are everywhere at the moment.'),
  p('Mounjaro, Wegovy, Ozempic, Retatrutide. Everyone has heard the names, plenty of people are using them and even more people are quietly thinking about them.'),
  p('Yet nobody quite knows whether they are allowed to mention them in the gym without the protein shaker police turning up.'),
  p('So, let’s talk about them properly.'),
  p('I’ll also be completely honest. As a personal trainer, admitting that I use weight loss medication might sound slightly hypocritical.'),
  p('However, I have lost 45 lb over the past 18 months using Mounjaro alongside personal training and regular gym attendance. Despite spending much of that time running a cafe and being surrounded by food every day, I am now in the best shape and condition of my life.'),
  p('Mounjaro has definitely helped me.'),
  p('But it did not lift a single weight, complete a workout or improve my fitness for me.'),
  p('That part came from training.'),

  h2('What are the benefits?'),
  p('Let’s start with the good news, because there is plenty of it.'),

  h3('Finally losing weight'),
  p('For a lot of people, this is the first time in years that the weight has actually started coming off.'),
  p('Not because they suddenly found willpower. Most people who have struggled with their weight have tried far harder than anyone gives them credit for. The medication quietens the constant hunger enough that a sensible plan finally has a chance to work.'),

  h3('Confidence'),
  p('Seeing real progress for the first time in years changes how you feel about yourself.'),
  p('Clothes fit better. You catch yourself in a mirror and actually like what you see. You stop dodging photos. That confidence spills into everything else.'),

  h3('Feeling better every day'),
  p('Carrying less weight makes everyday life easier. Stairs, walking the dog, playing with the kids, getting up off the floor.'),
  p('Many people notice more energy, better sleep and fewer aches in their knees, hips and back.'),

  h3('Real health benefits'),
  p('Losing excess weight can bring down blood pressure, improve blood sugar and lower the risk of type 2 diabetes, heart disease and joint problems. Some of these medicines were first developed to treat diabetes for exactly that reason.'),

  h3('Better sex'),
  p('Yes, we said it.'),
  p('Feeling more confident in your own skin, having more energy and simply feeling better in yourself can make a real difference in the bedroom. Plenty of people find their sex life improves as the weight comes off.'),

  h3('Actually wanting to go to the gym'),
  p('This is the one that matters most to us.'),
  p('When you have been stuck for years, the gym can feel pointless. Why put yourself through it when nothing ever changes?'),
  p('But once you see yourself improving, something shifts. You want to protect that progress. You want to get stronger, move better and find out what else you are capable of.'),
  p('For a lot of people, that is the moment the gym stops feeling like a punishment and becomes something they actually want to do.'),
  p('That is exactly where we come in.'),

  h2('Medication and movement can make a very good team'),
  p('For the right person, medically prescribed weight loss medication can be a genuinely useful tool.'),
  p('It can quieten food noise, reduce hunger and make a calorie controlled diet feel far more manageable. Seeing progress can also provide the confidence to walk into a gym, become more active and begin doing things that previously felt out of reach.'),
  p('There is absolutely no shame in getting help.'),
  p('We use medication to support all sorts of health conditions. Weight management does not suddenly become a moral test where everyone must struggle through it alone.'),
  p('The important point is that the injection should be part of the plan, not the entire plan.'),
  p('The aim should not simply be to become lighter. It should be to become healthier, stronger, fitter and more confident.'),

  h2('What are the risks?'),
  p('These medicines can have side effects and they are not suitable for everybody.'),
  p('Being open about the risks does not mean we are against them. It means we want people to use them responsibly.'),

  h3('Feeling sick, constipation, diarrhoea and stomach discomfort'),
  p('These are among the side effects.'),
  p('Eating smaller meals, taking your time, avoiding very large or fatty meals and drinking regularly throughout the day can help. Speak to your prescriber if symptoms are persistent, severe or getting worse.'),

  h3('Dehydration'),
  p('Vomiting, diarrhoea and simply forgetting to drink can leave you dehydrated, particularly when exercising.'),
  p('Keep fluids nearby, drink throughout the day and do not attempt a hard training session when you are unwell or unable to keep fluids down. Severe dehydration needs medical advice.'),

  h3('Losing muscle as well as fat'),
  p('When body weight comes down quickly, some of that loss can be muscle.'),
  p('That is not what we want.'),
  p('Regular resistance training, enough protein and a sensible rate of weight loss can all help preserve muscle.'),
  p('This is one of the biggest reasons why combining weight loss medication with the gym makes sense.'),

  h3('Not eating enough to train properly'),
  p('A greatly reduced appetite can occasionally turn into very low food intake. That can mean tiredness, dizziness, poor recovery and disappointing workouts.'),
  p('The goal is not to eat as little as humanly possible.'),
  p('It is to eat enough nutritious food to support your health while maintaining an appropriate calorie deficit.'),
  p('If you are regularly dizzy, weak or struggling to eat, speak to your prescriber.'),

  h3('Low blood sugar'),
  p('The risk can be greater for people taking certain diabetes medicines alongside a GLP 1 medicine.'),
  p('This needs individual advice from your doctor, diabetes team or pharmacist. Your trainer should also know that you have diabetes and understand what to do if symptoms appear during exercise.'),

  h3('Gallbladder problems and pancreatitis'),
  p('These are less common but potentially serious risks.'),
  p('Severe and persistent stomach pain, particularly pain spreading into the back with sickness or vomiting, requires urgent medical attention.'),
  p('This is not something to solve with more water, a protein shake or a gentle walk on the treadmill.'),

  h3('Pregnancy, contraception and surgery'),
  p('These medicines are not suitable during pregnancy. Mounjaro may also affect how well the contraceptive pill works for a period after starting treatment or increasing the dose.'),
  p('Anyone planning surgery or a procedure involving sedation should tell their medical team that they are using a GLP 1 medicine.'),
  p('These are conversations for your doctor, prescriber or pharmacist.'),

  h2('Where it comes from matters'),
  p('There are now lots of websites offering weight loss medication, and knowing which ones are legitimate can be confusing.'),
  p('Your first conversation should ideally be with your GP or another qualified medical professional.'),
  p('If you decide to explore private treatment, we can point you towards established providers with a good reputation.'),
  p('Always make sure you receive a proper medical consultation and that any prescription is dispensed by a registered UK pharmacy.'),
  p('Retatrutide is different. It is not currently approved for use in the UK outside authorised clinical trials, so products being sold as retatrutide should be avoided.'),

  h2('What can we do as your gym?'),
  p('We cannot prescribe medication, recommend dosages or decide whether a particular treatment is suitable for you.'),
  p('What we can do is listen without judgement and share our own experiences, and of those we know who are using these products.'),
  p('We can help you build a sensible training routine, focus on strength and fitness, manage changes in energy and recovery, and develop habits that support your results.'),
  p('You do not need to hide the fact that you are using weight loss medication. Knowing about it can help your trainer understand changes in your appetite, energy, recovery and performance.'),
  p('No judgement. No lectures. Just ask us for advice and we will help wherever we properly can.'),

  h2('The bottom line'),
  p('Weight loss medication is not cheating.'),
  p('It is also not magic.'),
  p('Used appropriately, and alongside regular exercise, good nutrition and a healthy attitude towards weight loss, it can be a powerful tool.'),
  p('For me, Mounjaro and personal training helped me lose 45 lb over 18 months. More importantly, the combination helped me become fitter, stronger and more confident.'),
  p('If you are using weight loss medication, considering it or simply have questions, come and speak to us.'),
  p('This conversation is already happening and, as gym providers, we have an obligation to be part of it.'),
]

const slug = 'glp-1s-weight-loss-and-the-gym'
const ref = db.collection('articles').doc(slug)
const existing = await ref.get()
await ref.set({
  title: 'GLP 1s, weight loss and the gym: let’s actually talk about it',
  summary: 'Weight loss injections are everywhere at the moment. So, let’s talk about them properly.',
  imageUrl: '/blog-images/glp1-banner.webp',
  author: 'Paul',
  published: true,
  blocks,
  publishedAt: existing.exists && existing.get('publishedAt') ? existing.get('publishedAt') : FieldValue.serverTimestamp(),
  updatedAt: FieldValue.serverTimestamp(),
}, { merge: true })
console.log(`Published "${slug}" with ${blocks.length} blocks.`)
