export function resolvePlanCreation({actorId,role,requestedUserId}:{actorId:string;role:string;requestedUserId?:string}){
 // the admin reviews plans; only the rep builds his own
 if(role!=="sales_rep")throw new Error("الخطة يعملها المندوب نفسه — تقدر تعتمدها أو ترجّعها له بملاحظة");
 void requestedUserId;
 return {ownerId:actorId,status:"pending" as const};
}
