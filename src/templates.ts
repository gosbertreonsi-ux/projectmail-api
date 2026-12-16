export class TemplateInputError extends Error {}
export type Template = "otp_code" | "welcome" | "order_created" | "delivery_update" | "custom_text";
export const templates: Template[] = ["otp_code", "welcome", "order_created", "delivery_update", "custom_text"];
function field(data: Record<string,string>, name: string, limit = 160): string {
  const value = data[name]?.trim();
  if (!value || value.length > limit || /[\r\n\x00-\x1f]/.test(value)) throw new TemplateInputError(`Missing or unsafe template field: ${name}`);
  return value;
}
export function renderTemplate(name: Template, fields: Record<string,string>): {subject: string; text: string} {
  const app = field(fields, "appName", 80);
  if (name === "otp_code") {
    const code = field(fields, "code", 8);
    if (!/^\d{8}$/.test(code)) throw new TemplateInputError("OTP must have eight digits");
    return { subject: `${app}: email verification code`, text: `Your ${app} verification code is ${code}. It expires in 10 minutes. Do not share it.` };
  }
  if (name === "welcome") return { subject: `Welcome to ${app}`, text: `Welcome to ${app}. Your account is ready.` };
  if (name === "order_created") {
    const order = field(fields, "orderNumber", 80);
    return { subject: `${app}: order ${order} received`, text: `We received your order ${order} at ${app}. Payment and delivery updates will follow.` };
  }
  if (name === "delivery_update") {
    const order = field(fields, "orderNumber", 80), status = field(fields, "status", 80);
    return { subject: `${app}: delivery update`, text: `Order ${order} delivery status: ${status}.` };
  }
  if (name === "custom_text") {
    const subject = field(fields, "subject", 180), text = fields.text?.trim();
    if (!text || text.length > 10000) throw new TemplateInputError("Invalid custom text");
    return { subject, text };
  }
  throw new TemplateInputError("Unsupported template");
}
