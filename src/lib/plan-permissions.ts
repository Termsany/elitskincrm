export function resolvePlanCreation({actorId,role,requestedUserId}:{actorId:string;role:string;requestedUserId?:string}){
 // the admin reviews plans; only the rep builds his own
 if(role!=="sales_rep")throw new Error("يُعدّ المندوب الخطة بنفسه — يمكنك اعتمادها أو إعادتها إليه مع ملاحظة");
 void requestedUserId;
 return {ownerId:actorId,status:"pending" as const};
}
