/** Copy this TypeScript client to backend services only; NEVER ship the API key to browsers. */
export class ProjectMailClient {
  constructor(private readonly baseUrl:string,private readonly apiKey:string){}
  private async post<T>(route:string,payload:unknown,idempotencyKey?:string):Promise<T>{
    const response=await fetch(`${this.baseUrl.replace(/\/$/,"")}${route}`,{
      method:"POST",redirect:"error",signal:AbortSignal.timeout(15_000),headers:{
        "Authorization":`Bearer ${this.apiKey}`,
        "Content-Type":"application/json",
        ...(idempotencyKey?{"Idempotency-Key":idempotencyKey}:{})
      },body:JSON.stringify(payload),
    });
    if(route==="/v1/otp/verify" && response.status===400){
      const body:unknown=await response.json().catch(()=>null);
      if((body as {verified?:unknown}|null)?.verified===false)return body as T;
    }
    if(!response.ok)throw new Error(`Mail API ${route} returned HTTP ${response.status}`);
    return response.json() as Promise<T>;
  }
  send(args:{to:string;template:"otp_code"|"welcome"|"order_created"|"delivery_update"|"custom_text";data:Record<string,string>;idempotencyKey:string}){
    const {idempotencyKey,...payload}=args;
    return this.post<{messageId:string;status:string}>("/v1/messages",payload,idempotencyKey);
  }
  issueOtp(args:{email:string;appName:string;purpose:"email_verification"|"password_reset";idempotencyKey:string}){
    const {idempotencyKey,...payload}=args;
    return this.post<{messageId:string;challengeId:string;status:string}>("/v1/otp/issue",payload,idempotencyKey);
  }
  verifyOtp(args:{challengeId:string;email:string;purpose:"email_verification"|"password_reset";code:string}){
    return this.post<{verified:boolean}>("/v1/otp/verify",args);
  }
}
