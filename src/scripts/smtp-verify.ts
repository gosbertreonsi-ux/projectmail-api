import "dotenv/config";
import nodemailer from "nodemailer";
import {readSelfHostedSmtpSettings} from "../selfhosted-smtp.js";

/** Tests authenticated SMTP submission and verified STARTTLS, but DOES NOT send mail. */
const settings=readSelfHostedSmtpSettings(process.env);
const transport=nodemailer.createTransport({
 host:settings.host,port:settings.port,secure:false,requireTLS:true,
 auth:{user:settings.username,pass:settings.password},
 tls:{servername:settings.tlsServername,rejectUnauthorized:true,minVersion:"TLSv1.2"},
 connectionTimeout:10000,greetingTimeout:10000,socketTimeout:10000
});
try{
 await transport.verify();
 console.log("PASS private SMTP authenticated submission and certificate-verified STARTTLS");
 console.log("Not tested: outbound TCP/25, open relay, DKIM, DNS, remote inbox delivery.");
}catch(e){
 console.error("FAIL private authenticated SMTP/TLS verification",e instanceof Error?e.name:"unknown");
 process.exitCode=2;
}finally{transport.close()}
