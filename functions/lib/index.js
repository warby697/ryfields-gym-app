import './config.js';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID, clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL, privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, '\n');
if (!getApps().length)
    initializeApp(projectId && clientEmail && privateKey ? { credential: cert({ projectId, clientEmail, privateKey }) } : undefined);
export { blockPerson, chaseList, markChased, sendChaseEmail, unblockPerson } from './callable/chaseList.js';
export { myFamily, addYoungPersonToMyAccount, setResponsibleAdult, acknowledgeCancellation, addMemberNote, claimMembership, completeRegistration, createFreeAccount, createMember, dismissAppWelcome, grantClassCredits, linkMemberAccount, selectMembershipPlan, setMemberChecked, setMemberJourney, updateGoalProgress, updateMember, updateOwnProfile } from './callable/members.js';
export { changeMembershipStatus, saveMembershipType } from './callable/memberships.js';
export { cancelMembership, restartMembershipForMember, suspendMembership } from './callable/membershipControl.js';
export { startMembershipCardCheckout } from './callable/joining.js';
export { recordCashPayment, setCashSchedule } from './callable/cash.js';
export { offerFreeWeek, startFreeTrial } from './callable/trial.js';
export { addPlanExercise, getWorkoutLogs, movePlanExercise, renamePlanDay, removePlanExercise, saveWorkoutSets, swapPlanExercise } from './callable/training.js';
export { addLead, getLeadSettings, importLeads, logCall, listLeads, previewLeadEmails, setLeadSettings, updateLead } from './callable/leads.js';
export { startDirectDebit, scheduleMembershipStart } from './callable/directDebit.js';
export { signUpInPerson } from './callable/signUpInPerson.js';
// GoCardless exports are enabled during the dedicated payment deployment once
// sandbox credentials have been stored in Secret Manager.
export { addWalkInToClass, bookClass, cancelClassBooking, cancelClassSession, markClassAttendance, saveClassSession, staffCancelClassBooking } from './callable/classes.js';
export { createCheckInChallenge, memberCheckIn, searchCheckInMembers, staffCheckIn } from './callable/checkin.js';
export { autoCheckoutVisits } from './scheduled/visits.js';
export { aggregateDailyMetrics } from './scheduled/metrics.js';
export { editClassTemplate, saveClassTemplate } from './callable/classTemplates.js';
export { saveEvent, deleteEvent } from './callable/events.js';
export { submitSessionFeedback } from './callable/feedback.js';
export { gymOccupancy } from './callable/stats.js';
export { getArticle, listArticles } from './callable/articles.js';
export { queueUrgentBroadcast, saveEmailTemplate, sendTemplateEmail } from './callable/emailTemplates.js';
export { confirmStripeEventCheckout, createStripeEventCheckout, createStripeShopCheckout, getStripeShopOrderStatus, previewGymPlusUpgrade, saveShopProduct, deleteShopProduct, listShopOrders, updateShopOrderStatus } from './callable/shop.js';
export { generateClassSessions } from './scheduled/classes.js';
export { aggregateOperationalReports } from './scheduled/operationalReports.js';
export { myNextPayment } from './callable/myPayment.js';
export { startFamilyAdd } from './callable/family.js';
