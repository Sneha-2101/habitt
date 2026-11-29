import { Resend } from "resend";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/lib/settings";
import { escapeHtml } from "@/lib/escape-html";
import { maskEmail, safeErrorSummary } from "@/lib/log-redact";
import { getStoreDisplayName, getStoreTagline } from "@/lib/store-identity";

const resendApiKey = process.env.RESEND_API_KEY;
const resend = resendApiKey ? new Resend(resendApiKey) : null;

async function getEmailSenderInfo() {
  let settings: Awaited<ReturnType<typeof getSettings>>;
  try {
    settings = await getSettings();
  } catch {
    settings = {
      id: "default",
      businessName: "",
      businessTagline: "",
      orderSenderEmail: "",
      ordersEmail: null,
      replyToEmail: null,
      supportEmail: "",
      refundProcessingHours: 48,
    } as unknown as Awaited<ReturnType<typeof getSettings>>;
  }

  const businessName = getStoreDisplayName(settings);
  const senderEmail = settings.ordersEmail?.trim() || settings.orderSenderEmail?.trim();
  const from =
    process.env.RESEND_FROM_EMAIL ||
    (senderEmail ? (businessName ? `${businessName} <${senderEmail}>` : senderEmail) : "onboarding@resend.dev");
  const replyTo = settings.replyToEmail?.trim() || settings.supportEmail?.trim() || undefined;

  return { from, replyTo, settings, businessName, tagline: getStoreTagline(settings) };
}

export async function sendOrderConfirmationEmail(orderId: string) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping order confirmation email for order ${orderId}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true, user: true },
    });

    if (!order) {
      console.error(`[Email] Order not found: ${orderId}`);
      return { success: false, reason: "Order not found" };
    }

    const recipientEmail = order.customerEmail || order.user?.email;
    if (!recipientEmail) {
      console.error(`[Email] No recipient email for order: ${orderId}`);
      return { success: false, reason: "No recipient email" };
    }

    const emailInfo = await getEmailSenderInfo();

    const address = typeof order.shippingAddress === "object" && order.shippingAddress !== null
      ? (order.shippingAddress as Record<string, string | undefined>)
      : {};

    const formattedAddress = [
      address.addressLine1 || address.street,
      address.addressLine2,
      address.city,
      address.state,
      address.pincode || address.postalCode,
    ].filter(Boolean).join(", ");

    const itemsHtml = order.items
      .map(
        (item) => `
        <tr>
          <td style="padding: 8px; border-bottom: 1px solid #eee;">${escapeHtml(item.name)} (${escapeHtml(item.size)}${item.color ? ` · ${escapeHtml(item.color)}` : ""})</td>
          <td style="padding: 8px; border-bottom: 1px solid #eee; text-align: center;">${escapeHtml(item.qty)}</td>
          <td style="padding: 8px; border-bottom: 1px solid #eee; text-align: right;">₹${((item.unitPrice * item.qty) / 100).toFixed(2)}</td>
        </tr>
      `
      )
      .join("");

    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 24px; font-weight: 600; margin-bottom: 8px;">Order Confirmation</h2>
        <p style="color: #666; margin-bottom: 24px;">Thank you for your purchase with ${escapeHtml(emailInfo.businessName)}!</p>

        <div style="background-color: #ffffff; border: 1px solid #e5e5e5; border-radius: 8px; padding: 16px; margin-bottom: 24px;">
          <p style="margin: 0 0 8px 0;"><strong>Order ID:</strong> #${escapeHtml(order.displayId)}</p>
          <p style="margin: 0 0 8px 0;"><strong>Customer:</strong> ${escapeHtml(order.customerName)}</p>
          <p style="margin: 0 0 8px 0;"><strong>Shipping Address:</strong> ${escapeHtml(formattedAddress) || "Standard Shipping"}</p>
        </div>

        <table style="width: 100%; border-collapse: collapse; background-color: #ffffff; border: 1px solid #e5e5e5; border-radius: 8px; margin-bottom: 24px;">
          <thead>
            <tr style="background-color: #f0ede6; text-align: left;">
              <th style="padding: 10px; border-bottom: 1px solid #ddd;">Item</th>
              <th style="padding: 10px; border-bottom: 1px solid #ddd; text-align: center;">Qty</th>
              <th style="padding: 10px; border-bottom: 1px solid #ddd; text-align: right;">Price</th>
            </tr>
          </thead>
          <tbody>
            ${itemsHtml}
          </tbody>
        </table>

        <div style="text-align: right; background-color: #ffffff; border: 1px solid #e5e5e5; border-radius: 8px; padding: 16px; margin-bottom: 24px;">
          <p style="margin: 0 0 4px 0; color: #666;">Subtotal: ₹${(order.subtotal / 100).toFixed(2)}</p>
          <p style="margin: 0 0 8px 0; color: #666;">Shipping: ${order.shippingFee === 0 ? "Free" : `₹${(order.shippingFee / 100).toFixed(2)}`}</p>
          <h3 style="margin: 0; font-size: 18px; font-weight: 700; color: #111;">Total Paid: ₹${(order.total / 100).toFixed(2)}</h3>
        </div>

        <p style="font-size: 12px; color: #888; text-align: center; margin-top: 32px;">
          ${escapeHtml(emailInfo.businessName)} — ${escapeHtml(emailInfo.tagline)}
        </p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: recipientEmail,
      subject: `Order Confirmation #${order.displayId} — ${emailInfo.businessName}`,
      html: htmlContent,
    });

    console.log(`[Email] Confirmation sent for order ${order.displayId} to ${maskEmail(recipientEmail)}:`, response);
    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send order confirmation email for ${orderId}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export async function sendShipmentNotificationEmail(orderId: string) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping shipment notification email for order ${orderId}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { user: true },
    });

    if (!order) {
      console.error(`[Email] Order not found: ${orderId}`);
      return { success: false, reason: "Order not found" };
    }

    const recipientEmail = order.customerEmail || order.user?.email;
    if (!recipientEmail) {
      console.error(`[Email] No recipient email for order: ${orderId}`);
      return { success: false, reason: "No recipient email" };
    }

    const emailInfo = await getEmailSenderInfo();

    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 24px; font-weight: 600; margin-bottom: 8px;">Your Order Has Shipped!</h2>
        <p style="color: #666; margin-bottom: 24px;">Great news! Your package for order #${escapeHtml(order.displayId)} is on its way.</p>

        <div style="background-color: #ffffff; border: 1px solid #e5e5e5; border-radius: 8px; padding: 16px; margin-bottom: 24px;">
          <p style="margin: 0 0 8px 0;"><strong>Courier Partner:</strong> ${escapeHtml(order.courierName || "Express Courier")}</p>
          <p style="margin: 0 0 8px 0;"><strong>Tracking / AWB Number:</strong> ${escapeHtml(order.awbNumber || "Pending")}</p>
          ${
            order.trackingUrl
              ? `<p style="margin: 16px 0 0 0;"><a href="${escapeHtml(order.trackingUrl)}" target="_blank" style="background-color: #111; color: #fff; text-decoration: none; padding: 10px 18px; border-radius: 4px; display: inline-block; font-size: 13px; font-weight: 500;">Track Shipment →</a></p>`
              : ""
          }
        </div>

        <p style="font-size: 12px; color: #888; text-align: center; margin-top: 32px;">
          ${escapeHtml(emailInfo.businessName)} — ${escapeHtml(emailInfo.tagline)}
        </p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: recipientEmail,
      subject: `Your order #${order.displayId} has shipped! — ${emailInfo.businessName}`,
      html: htmlContent,
    });

    console.log(`[Email] Shipment notification sent for order ${order.displayId} to ${maskEmail(recipientEmail)}:`, response);
    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send shipment notification email for ${orderId}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export async function sendOutForDeliveryEmail(orderId: string) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping out for delivery email for order ${orderId}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { user: true },
    });

    if (!order) {
      console.error(`[Email] Order not found: ${orderId}`);
      return { success: false, reason: "Order not found" };
    }

    const recipientEmail = order.customerEmail || order.user?.email;
    if (!recipientEmail) {
      console.error(`[Email] No recipient email for order: ${orderId}`);
      return { success: false, reason: "No recipient email" };
    }

    const emailInfo = await getEmailSenderInfo();

    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 24px; font-weight: 600; margin-bottom: 8px;">Your Order is Out for Delivery! 🚚</h2>
        <p style="color: #666; margin-bottom: 24px;">Exciting news! Your package for order #${escapeHtml(order.displayId)} is out for delivery and will reach you today.</p>

        <div style="background-color: #ffffff; border: 1px solid #e5e5e5; border-radius: 8px; padding: 16px; margin-bottom: 24px;">
          <p style="margin: 0 0 8px 0;"><strong>Order ID:</strong> #${escapeHtml(order.displayId)}</p>
          ${order.courierName ? `<p style="margin: 0 0 8px 0;"><strong>Courier:</strong> ${escapeHtml(order.courierName)}</p>` : ""}
          ${order.awbNumber ? `<p style="margin: 0 0 8px 0;"><strong>Tracking Number:</strong> ${escapeHtml(order.awbNumber)}</p>` : ""}
          ${
            order.trackingUrl
              ? `<p style="margin: 16px 0 0 0;"><a href="${escapeHtml(order.trackingUrl)}" style="background-color: #111; color: #fff; text-decoration: none; padding: 10px 18px; border-radius: 4px; display: inline-block; font-size: 13px; font-weight: 500;">Track Live Delivery →</a></p>`
              : ""
          }
        </div>

        <p style="font-size: 12px; color: #888; text-align: center; margin-top: 32px;">
          ${escapeHtml(emailInfo.businessName)} — ${escapeHtml(emailInfo.tagline)}
        </p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: recipientEmail,
      subject: `Out for Delivery: Order #${order.displayId} — ${emailInfo.businessName}`,
      html: htmlContent,
    });

    console.log(`[Email] Out for delivery email sent for order ${order.displayId} to ${maskEmail(recipientEmail)}:`, response);
    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send out for delivery email for ${orderId}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export async function sendCancellationEmail(orderId: string) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping cancellation email for order ${orderId}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { user: true },
    });

    if (!order) {
      console.error(`[Email] Order not found: ${orderId}`);
      return { success: false, reason: "Order not found" };
    }

    const recipientEmail = order.customerEmail || order.user?.email;
    if (!recipientEmail) {
      console.error(`[Email] No recipient email for order: ${orderId}`);
      return { success: false, reason: "No recipient email" };
    }

    const emailInfo = await getEmailSenderInfo();
    const isRefunded = !!order.refundAmount && order.refundAmount > 0;

    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 24px; font-weight: 600; margin-bottom: 8px;">Order Cancellation Confirmed</h2>
        <p style="color: #666; margin-bottom: 24px;">Your order #${escapeHtml(order.displayId)} has been cancelled.</p>

        <div style="background-color: #ffffff; border: 1px solid #e5e5e5; border-radius: 8px; padding: 16px; margin-bottom: 24px;">
          <p style="margin: 0 0 8px 0;"><strong>Order ID:</strong> #${escapeHtml(order.displayId)}</p>
          <p style="margin: 0 0 8px 0;"><strong>Cancellation Reason:</strong> ${escapeHtml(order.cancellationReason || "Requested by customer")}</p>
          ${
            isRefunded
              ? `<p style="margin: 8px 0 0 0; color: #15803d;"><strong>Refund Processed:</strong> ₹${((order.refundAmount || 0) / 100).toFixed(2)} (Ref: ${escapeHtml(order.razorpayRefundId || "N/A")})</p>
                 <p style="margin: 4px 0 0 0; font-size: 12px; color: #666;">We start your refund within ${emailInfo.settings.refundProcessingHours} hours of approving the return; how long your bank takes to credit it is outside our control.</p>`
              : `<p style="margin: 8px 0 0 0; color: #666;">No payment was captured for this order.</p>`
          }
        </div>

        <p style="font-size: 12px; color: #888; text-align: center; margin-top: 32px;">
          ${escapeHtml(emailInfo.businessName)} — ${escapeHtml(emailInfo.tagline)}
        </p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: recipientEmail,
      subject: `Order #${order.displayId} Cancelled — ${emailInfo.businessName}`,
      html: htmlContent,
    });

    console.log(`[Email] Cancellation email sent for order ${order.displayId} to ${maskEmail(recipientEmail)}:`, response);
    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send cancellation email for ${orderId}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export async function sendDeliveredEmail(orderId: string) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping delivery notification email for order ${orderId}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { user: true },
    });

    if (!order) {
      console.error(`[Email] Order not found: ${orderId}`);
      return { success: false, reason: "Order not found" };
    }

    const recipientEmail = order.customerEmail || order.user?.email;
    if (!recipientEmail) {
      console.error(`[Email] No recipient email for order: ${orderId}`);
      return { success: false, reason: "No recipient email" };
    }

    const emailInfo = await getEmailSenderInfo();

    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 24px; font-weight: 600; margin-bottom: 8px;">Your Order Has Been Delivered! 🎉</h2>
        <p style="color: #666; margin-bottom: 24px;">Your order #${escapeHtml(order.displayId)} has been successfully delivered. We hope you love your new ${escapeHtml(emailInfo.businessName)} pieces!</p>

        <div style="background-color: #ffffff; border: 1px solid #e5e5e5; border-radius: 8px; padding: 16px; margin-bottom: 24px;">
          <p style="margin: 0 0 8px 0;"><strong>Order ID:</strong> #${escapeHtml(order.displayId)}</p>
          <p style="margin: 0 0 8px 0;"><strong>Delivery Date:</strong> ${order.deliveredAt ? new Date(order.deliveredAt).toLocaleDateString("en-IN") : new Date().toLocaleDateString("en-IN")}</p>
          <p style="margin: 16px 0 0 0;"><a href="${process.env.NEXTAUTH_URL || 'http://localhost:3000'}/account" style="background-color: #111; color: #fff; text-decoration: none; padding: 10px 18px; border-radius: 4px; display: inline-block; font-size: 13px; font-weight: 500;">View Order & Review →</a></p>
        </div>

        <p style="font-size: 12px; color: #888; text-align: center; margin-top: 32px;">
          ${escapeHtml(emailInfo.businessName)} — ${escapeHtml(emailInfo.tagline)}
        </p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: recipientEmail,
      subject: `Order #${order.displayId} Delivered! — ${emailInfo.businessName}`,
      html: htmlContent,
    });

    console.log(`[Email] Delivery email sent for order ${order.displayId} to ${maskEmail(recipientEmail)}:`, response);
    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send delivery notification email for ${orderId}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export async function sendBackInStockEmail(email: string, productName: string, productSlug: string, size: string) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping back in stock email for ${maskEmail(email)}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const emailInfo = await getEmailSenderInfo();
    const appUrl = process.env.NEXTAUTH_URL || "http://localhost:3000";

    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 24px; font-weight: 600; margin-bottom: 8px;">Back in Stock! 🎉</h2>
        <p style="color: #666; margin-bottom: 24px;">Great news! <strong>${escapeHtml(productName)}</strong> (Size: ${escapeHtml(size)}) is now back in stock.</p>
        <p style="margin-bottom: 24px;">
          <a href="${appUrl}/product/${escapeHtml(productSlug)}" style="background-color: #111; color: #fff; text-decoration: none; padding: 12px 24px; border-radius: 4px; display: inline-block; font-size: 13px; font-weight: 500;">
            Shop ${escapeHtml(productName)} Now →
          </a>
        </p>
        <p style="font-size: 12px; color: #888; text-align: center; margin-top: 32px;">${escapeHtml(emailInfo.businessName)} — ${escapeHtml(emailInfo.tagline)}</p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: email,
      subject: `${productName} is back in stock! — ${emailInfo.businessName}`,
      html: htmlContent,
    });

    console.log(`[Email] Back-in-stock email sent to ${maskEmail(email)} for ${productName}:`, response);
    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send back-in-stock email to ${maskEmail(email)}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export async function sendNewsletterWelcomeEmail(email: string, couponCodeInput?: string) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping newsletter welcome email for ${maskEmail(email)}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const emailInfo = await getEmailSenderInfo();
    const settings = emailInfo.settings;
    const couponCode = couponCodeInput || settings.welcomeCouponCode;
    const couponPercent = settings.welcomeCouponPercent;
    const appUrl = process.env.NEXTAUTH_URL || "http://localhost:3000";

    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 24px; font-weight: 600; margin-bottom: 8px;">Welcome to ${escapeHtml(settings.businessName)}! 🌿</h2>
        <p style="color: #666; margin-bottom: 20px;">Thank you for joining our newsletter. Here is your ${escapeHtml(couponPercent)}% discount coupon for your first purchase:</p>

        <div style="background-color: #ffffff; border: 1px dashed #111; border-radius: 8px; padding: 20px; text-align: center; margin-bottom: 24px;">
          <span style="font-family: monospace; font-size: 22px; font-weight: 700; letter-spacing: 2px; color: #111;">${escapeHtml(couponCode)}</span>
          <p style="font-size: 12px; color: #666; margin: 8px 0 0 0;">Use at checkout for ${escapeHtml(couponPercent)}% off your entire first order.</p>
        </div>

        <p style="text-align: center;">
          <a href="${appUrl}/shop" style="background-color: #111; color: #fff; text-decoration: none; padding: 12px 24px; border-radius: 4px; display: inline-block; font-size: 13px; font-weight: 500;">
            Explore the Collection →
          </a>
        </p>

        <p style="font-size: 12px; color: #888; text-align: center; margin-top: 32px;">${escapeHtml(settings.businessName)} — ${escapeHtml(settings.businessTagline)}</p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: email,
      subject: `Welcome to ${settings.businessName} — Here is your ${couponPercent}% off code`,
      html: htmlContent,
    });

    console.log(`[Email] Newsletter welcome email sent to ${maskEmail(email)}:`, response);
    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send newsletter welcome email to ${maskEmail(email)}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export async function sendAbandonedCartEmail(email: string, customerName: string, displayId: string) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping abandoned cart email for order ${displayId}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const emailInfo = await getEmailSenderInfo();
    const appUrl = process.env.NEXTAUTH_URL || "http://localhost:3000";

    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 24px; font-weight: 600; margin-bottom: 8px;">Still thinking about it?</h2>
        <p style="color: #666; margin-bottom: 24px;">Hi ${escapeHtml(customerName)}, we noticed you left items in your cart for order #${escapeHtml(displayId)}. Your selection is still saved for you.</p>

        <p style="margin-bottom: 24px;">
          <a href="${appUrl}/checkout" style="background-color: #111; color: #fff; text-decoration: none; padding: 12px 24px; border-radius: 4px; display: inline-block; font-size: 13px; font-weight: 500;">
            Complete Your Purchase →
          </a>
        </p>

        <p style="font-size: 12px; color: #888; text-align: center; margin-top: 32px;">${escapeHtml(emailInfo.businessName)} — ${escapeHtml(emailInfo.tagline)}</p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: email,
      subject: `Did you forget something? — ${emailInfo.businessName}`,
      html: htmlContent,
    });

    console.log(`[Email] Abandoned cart email sent for order ${displayId} to ${maskEmail(email)}:`, response);
    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send abandoned cart email to ${maskEmail(email)}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export async function sendReviewRequestEmail(orderId: string) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping review request email for order ${orderId}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { items: true, user: true },
    });

    if (!order) return { success: false, reason: "Order not found" };

    const recipientEmail = order.customerEmail || order.user?.email;
    if (!recipientEmail) return { success: false, reason: "No recipient email" };

    const emailInfo = await getEmailSenderInfo();
    const appUrl = process.env.NEXTAUTH_URL || "http://localhost:3000";

    const itemLinks = order.items
      .map(
        (item) => `
        <li style="margin-bottom: 8px;">
          <strong>${escapeHtml(item.name)}</strong> — 
          <a href="${appUrl}/product/${escapeHtml(item.productId)}" style="color: #111; font-weight: 500;">Write a review →</a>
        </li>
      `
      )
      .join("");

    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 24px; font-weight: 600; margin-bottom: 8px;">How are your new ${escapeHtml(emailInfo.businessName)} pieces?</h2>
        <p style="color: #666; margin-bottom: 24px;">Hi ${escapeHtml(order.customerName)}, we hope you are enjoying order #${escapeHtml(order.displayId)}. We'd love to hear your feedback!</p>

        <div style="background-color: #ffffff; border: 1px solid #e5e5e5; border-radius: 8px; padding: 16px; margin-bottom: 24px;">
          <ul style="padding-left: 20px; margin: 0;">
            ${itemLinks}
          </ul>
        </div>

        <p style="font-size: 12px; color: #888; text-align: center; margin-top: 32px;">${escapeHtml(emailInfo.businessName)} — ${escapeHtml(emailInfo.tagline)}</p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: recipientEmail,
      subject: `How are your new pieces? Leave a review — ${emailInfo.businessName}`,
      html: htmlContent,
    });

    console.log(`[Email] Review request email sent for order ${order.displayId} to ${maskEmail(recipientEmail)}:`, response);
    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send review request email for ${orderId}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export async function sendBirthdayDiscountEmail(email: string, userName: string, couponCode: string, percent: number) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping birthday email for ${maskEmail(email)}. Code: ${couponCode}`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const emailInfo = await getEmailSenderInfo();
    const appUrl = process.env.NEXTAUTH_URL || "http://localhost:3000";

    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 24px; font-weight: 600; margin-bottom: 8px;">Happy Birthday, ${escapeHtml(userName)}! 🎂</h2>
        <p style="color: #666; margin-bottom: 24px;">To celebrate your special day, here is an exclusive ${escapeHtml(percent)}% discount on your next ${escapeHtml(emailInfo.businessName)} purchase!</p>

        <div style="background-color: #ffffff; border: 1px dashed #111; border-radius: 8px; padding: 20px; text-align: center; margin-bottom: 24px;">
          <span style="font-family: monospace; font-size: 22px; font-weight: 700; letter-spacing: 2px; color: #111;">${escapeHtml(couponCode)}</span>
          <p style="font-size: 12px; color: #666; margin: 8px 0 0 0;">Valid for 30 days. Single use per customer.</p>
        </div>

        <p style="text-align: center;">
          <a href="${appUrl}/shop" style="background-color: #111; color: #fff; text-decoration: none; padding: 12px 24px; border-radius: 4px; display: inline-block; font-size: 13px; font-weight: 500;">
            Treat Yourself Today →
          </a>
        </p>

        <p style="font-size: 12px; color: #888; text-align: center; margin-top: 32px;">${escapeHtml(emailInfo.businessName)} — ${escapeHtml(emailInfo.tagline)}</p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: email,
      subject: `Happy Birthday! Here is ${percent}% off your next purchase — ${emailInfo.businessName}`,
      html: htmlContent,
    });

    console.log(`[Email] Birthday discount email sent to ${maskEmail(email)} (${couponCode}):`, response);
    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send birthday discount email to ${maskEmail(email)}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export async function sendStoreCreditIssuedEmail(email: string, userName: string, amountPaise: number, reason: string) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping store credit email for ${maskEmail(email)}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const emailInfo = await getEmailSenderInfo();
    const appUrl = process.env.NEXTAUTH_URL || "http://localhost:3000";
    const amountRupees = (amountPaise / 100).toFixed(2);

    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 24px; font-weight: 600; margin-bottom: 8px;">Store Credit Added 💳</h2>
        <p style="color: #666; margin-bottom: 24px;">Hi ${escapeHtml(userName)}, ₹${amountRupees} store credit has been added to your ${escapeHtml(emailInfo.businessName)} account.</p>

        <div style="background-color: #ffffff; border: 1px solid #e5e5e5; border-radius: 8px; padding: 16px; margin-bottom: 24px;">
          <p style="margin: 0 0 8px 0;"><strong>Credit Added:</strong> ₹${amountRupees}</p>
          <p style="margin: 0 0 8px 0;"><strong>Reason:</strong> ${escapeHtml(reason)}</p>
          <p style="margin: 0; font-size: 12px; color: #666;">Store credit never expires and will automatically apply at checkout.</p>
        </div>

        <p style="text-align: center;">
          <a href="${appUrl}/account" style="background-color: #111; color: #fff; text-decoration: none; padding: 12px 24px; border-radius: 4px; display: inline-block; font-size: 13px; font-weight: 500;">
            View Account Ledger →
          </a>
        </p>

        <p style="font-size: 12px; color: #888; text-align: center; margin-top: 32px;">${escapeHtml(emailInfo.businessName)} — ${escapeHtml(emailInfo.tagline)}</p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: email,
      subject: `₹${amountRupees} store credit added to your account — ${emailInfo.businessName}`,
      html: htmlContent,
    });

    console.log(`[Email] Store credit notification email sent to ${maskEmail(email)}:`, response);
    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send store credit notification email to ${maskEmail(email)}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export async function sendStaffSignInAlertEmail(params: {
  to: string;
  name: string;
  time: string;
  userAgent: string;
  ipPrefix: string;
}) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping staff sign-in alert email for ${maskEmail(params.to)}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const emailInfo = await getEmailSenderInfo();
    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 20px; font-weight: 600; margin-bottom: 8px;">New sign-in to ${escapeHtml(emailInfo.businessName)} admin</h2>
        <p style="color: #666; margin-bottom: 20px; font-size: 14px;">Hi ${escapeHtml(params.name)}, a new sign-in to your admin account was detected.</p>
        <div style="background-color: #ffffff; border: 1px solid #e5e5e5; border-radius: 8px; padding: 16px; margin-bottom: 24px; font-size: 13px;">
          <p style="margin: 0 0 8px 0;"><strong>Time:</strong> ${escapeHtml(params.time)}</p>
          <p style="margin: 0 0 8px 0;"><strong>Device / Browser:</strong> ${escapeHtml(params.userAgent)}</p>
          <p style="margin: 0;"><strong>IP Network:</strong> ${escapeHtml(params.ipPrefix)}</p>
        </div>
        <p style="font-size: 12px; color: #888;">If this wasn't you, please immediately revoke your sessions and alert the owner.</p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: params.to,
      subject: `New sign-in to ${emailInfo.businessName} admin`,
      html: htmlContent,
    });

    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send staff sign-in alert to ${maskEmail(params.to)}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export async function sendContactChangedAlertEmail(params: {
  to: string;
  name?: string | null;
  channel: "EMAIL" | "PHONE";
}) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping contact change alert email for ${maskEmail(params.to)}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const emailInfo = await getEmailSenderInfo();
    const channelLabel = params.channel === "EMAIL" ? "email address" : "phone number";
    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 20px; font-weight: 600; margin-bottom: 8px;">Security Notice: Contact Details Updated</h2>
        <p style="color: #666; margin-bottom: 20px; font-size: 14px;">Hi ${escapeHtml(params.name || "Customer")},</p>
        <p style="color: #666; margin-bottom: 20px; font-size: 14px;">The ${channelLabel} linked to your ${escapeHtml(emailInfo.businessName)} account was recently updated.</p>
        <p style="font-size: 12px; color: #888;">If you did not make this change, please sign in immediately to secure your account or contact our support team.</p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: params.to,
      subject: `Security Alert: Contact details updated — ${emailInfo.businessName}`,
      html: htmlContent,
    });

    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send contact change alert to ${maskEmail(params.to)}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export async function sendReturnRequestedEmail(returnId: string) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping return requested email for return ${returnId}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const returnReq = await prisma.returnRequest.findUnique({
      where: { id: returnId },
      include: {
        order: { include: { user: true } },
        items: { include: { orderItem: true } },
      },
    });

    if (!returnReq) return { success: false, reason: "Return request not found" };

    const recipientEmail = returnReq.order.customerEmail || returnReq.order.user?.email;
    if (!recipientEmail) return { success: false, reason: "No recipient email" };

    const emailInfo = await getEmailSenderInfo();
    const itemsHtml = returnReq.items
      .map(
        (it) =>
          `<li style="margin-bottom: 6px;">${escapeHtml(it.orderItem.name)} (${escapeHtml(
            it.orderItem.size
          )}) × ${it.qty}</li>`
      )
      .join("");

    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 20px; font-weight: 600; margin-bottom: 8px;">Return Request Received</h2>
        <p style="color: #666; margin-bottom: 16px;">Hi ${escapeHtml(
          returnReq.order.customerName
        )}, we received your return request for Order #${escapeHtml(returnReq.order.displayId)}.</p>
        <div style="background-color: #fff; border: 1px solid #e5e5e5; border-radius: 6px; padding: 16px; margin-bottom: 16px;">
          <p style="font-size: 13px; font-weight: 600; margin-bottom: 8px;">Items to Return:</p>
          <ul style="padding-left: 20px; margin: 0; font-size: 13px;">${itemsHtml}</ul>
        </div>
        <p style="font-size: 13px; color: #666;">Our team will review your request shortly. You can track status in your account.</p>
        <p style="font-size: 12px; color: #888; text-align: center; margin-top: 24px;">${escapeHtml(
          emailInfo.businessName
        )}</p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: recipientEmail,
      subject: `Return Request Received: Order #${returnReq.order.displayId}`,
      html: htmlContent,
    });

    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send return requested email for return ${returnId}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export async function sendReturnApprovedEmail(returnId: string) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping return approved email for return ${returnId}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const returnReq = await prisma.returnRequest.findUnique({
      where: { id: returnId },
      include: { order: { include: { user: true } } },
    });

    if (!returnReq) return { success: false, reason: "Return request not found" };

    const recipientEmail = returnReq.order.customerEmail || returnReq.order.user?.email;
    if (!recipientEmail) return { success: false, reason: "No recipient email" };

    const emailInfo = await getEmailSenderInfo();
    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 20px; font-weight: 600; margin-bottom: 8px;">Return Approved</h2>
        <p style="color: #666; margin-bottom: 16px;">Hi ${escapeHtml(
          returnReq.order.customerName
        )}, your return request for Order #${escapeHtml(
      returnReq.order.displayId
    )} has been approved.</p>
        <p style="font-size: 13px; color: #666;">Please pack the items securely. Our courier partner will schedule reverse pickup. Once received and inspected, your refund will be processed.</p>
        <p style="font-size: 12px; color: #888; text-align: center; margin-top: 24px;">${escapeHtml(
          emailInfo.businessName
        )}</p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: recipientEmail,
      subject: `Return Approved: Order #${returnReq.order.displayId}`,
      html: htmlContent,
    });

    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send return approved email for return ${returnId}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export async function sendReturnRejectedEmail(returnId: string, reason: string) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping return rejected email for return ${returnId}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const returnReq = await prisma.returnRequest.findUnique({
      where: { id: returnId },
      include: { order: { include: { user: true } } },
    });

    if (!returnReq) return { success: false, reason: "Return request not found" };

    const recipientEmail = returnReq.order.customerEmail || returnReq.order.user?.email;
    if (!recipientEmail) return { success: false, reason: "No recipient email" };

    const emailInfo = await getEmailSenderInfo();
    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 20px; font-weight: 600; margin-bottom: 8px;">Return Request Update</h2>
        <p style="color: #666; margin-bottom: 16px;">Hi ${escapeHtml(
          returnReq.order.customerName
        )}, your return request for Order #${escapeHtml(
      returnReq.order.displayId
    )} could not be approved.</p>
        <div style="background-color: #fff; border: 1px solid #e5e5e5; border-radius: 6px; padding: 16px; margin-bottom: 16px;">
          <p style="font-size: 13px; font-weight: 600; margin-bottom: 4px;">Reason:</p>
          <p style="font-size: 13px; color: #666; margin: 0;">${escapeHtml(reason)}</p>
        </div>
        <p style="font-size: 13px; color: #666;">If you have any questions, please reply to this email.</p>
        <p style="font-size: 12px; color: #888; text-align: center; margin-top: 24px;">${escapeHtml(
          emailInfo.businessName
        )}</p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: recipientEmail,
      subject: `Return Request Rejected: Order #${returnReq.order.displayId}`,
      html: htmlContent,
    });

    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send return rejected email for return ${returnId}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export async function sendReturnReceivedEmail(returnId: string) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping return received email for return ${returnId}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const returnReq = await prisma.returnRequest.findUnique({
      where: { id: returnId },
      include: { order: { include: { user: true } } },
    });

    if (!returnReq) return { success: false, reason: "Return request not found" };

    const recipientEmail = returnReq.order.customerEmail || returnReq.order.user?.email;
    if (!recipientEmail) return { success: false, reason: "No recipient email" };

    const emailInfo = await getEmailSenderInfo();
    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 20px; font-weight: 600; margin-bottom: 8px;">Returned Items Received</h2>
        <p style="color: #666; margin-bottom: 16px;">Hi ${escapeHtml(
          returnReq.order.customerName
        )}, we have received the returned items for Order #${escapeHtml(
      returnReq.order.displayId
    )}.</p>
        <p style="font-size: 13px; color: #666;">Your refund will be initiated following standard verification.</p>
        <p style="font-size: 12px; color: #888; text-align: center; margin-top: 24px;">${escapeHtml(
          emailInfo.businessName
        )}</p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: recipientEmail,
      subject: `Returned Items Received: Order #${returnReq.order.displayId}`,
      html: htmlContent,
    });

    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send return received email for return ${returnId}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

import { formatReturnRefundMethodDescription, type RefundEmailSplit } from "@/lib/returns/refund-email";

export async function sendReturnRefundedEmail(
  returnId: string,
  amountPaise: number,
  method: string,
  split?: RefundEmailSplit
) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping return refunded email for return ${returnId}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const returnReq = await prisma.returnRequest.findUnique({
      where: { id: returnId },
      include: { order: { include: { user: true } } },
    });

    if (!returnReq) return { success: false, reason: "Return request not found" };

    const recipientEmail = returnReq.order.customerEmail || returnReq.order.user?.email;
    if (!recipientEmail) return { success: false, reason: "No recipient email" };

    const emailInfo = await getEmailSenderInfo();
    const methodDescription = formatReturnRefundMethodDescription(method, split);

    const htmlContent = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
        <h2 style="font-size: 20px; font-weight: 600; margin-bottom: 8px;">Refund Initiated</h2>
        <p style="color: #666; margin-bottom: 16px;">Hi ${escapeHtml(
          returnReq.order.customerName
        )}, a refund of ₹${(amountPaise / 100).toFixed(2)} has been ${methodDescription} for Order #${escapeHtml(
      returnReq.order.displayId
    )}.</p>
        <p style="font-size: 13px; color: #666;">Thank you for shopping with ${escapeHtml(
          emailInfo.businessName
        )}.</p>
        <p style="font-size: 12px; color: #888; text-align: center; margin-top: 24px;">${escapeHtml(
          emailInfo.businessName
        )}</p>
      </div>
    `;

    const response = await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: recipientEmail,
      subject: `Refund Initiated: Order #${returnReq.order.displayId}`,
      html: htmlContent,
    });

    return { success: true, data: response };
  } catch (error) {
    console.error(`[Email] Failed to send return refunded email for return ${returnId}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export async function sendTicketEventEmail(
  type: string,
  payload: Record<string, unknown>
): Promise<{ success: boolean; error?: unknown; reason?: string }> {
  const recipientEmail =
    (typeof payload.recipientEmail === "string" ? payload.recipientEmail : null) ||
    (typeof payload.customerEmail === "string" ? payload.customerEmail : null);

  if (!recipientEmail) {
    return { success: false, reason: "Missing recipient email in ticket payload" };
  }

  const ticketNumber = typeof payload.ticketNumber === "string" ? payload.ticketNumber : "Ticket";
  const subjectStr = typeof payload.subject === "string" ? payload.subject : "";
  const bodyText = typeof payload.body === "string" ? payload.body : "";
  const viewUrl = typeof payload.viewUrl === "string" ? payload.viewUrl : "";
  const customerName = typeof payload.customerName === "string" ? payload.customerName : "Customer";

  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Mock dispatch for ${type} to ${maskEmail(recipientEmail)}`);
    return { success: true };
  }

  try {
    const emailInfo = await getEmailSenderInfo();
    let emailSubject = `[${ticketNumber}] ${subjectStr}`;
    let htmlContent = "";

    if (type === "TICKET_ACKNOWLEDGED") {
      emailSubject = `[${ticketNumber}] We have received your request: ${subjectStr}`;
      htmlContent = `
        <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
          <h2 style="font-size: 20px; font-weight: 600; margin-bottom: 8px;">Ticket Acknowledged (${escapeHtml(ticketNumber)})</h2>
          <p style="color: #666; margin-bottom: 16px;">Hi ${escapeHtml(customerName)}, we have received your support request regarding &quot;${escapeHtml(subjectStr)}&quot;.</p>
          <p style="color: #666; margin-bottom: 16px;">Our team acknowledges grievances within 48 hours and strives to resolve all matters within one month.</p>
          <div style="background-color: #ffffff; border: 1px solid #e5e5e5; border-radius: 6px; padding: 16px; margin: 16px 0; font-size: 13px;">
            ${escapeHtml(bodyText)}
          </div>
          <p style="font-size: 12px; color: #888;">${escapeHtml(emailInfo.businessName)} Support</p>
        </div>
      `;
    } else if (type === "TICKET_GUEST_LINK") {
      emailSubject = `[${ticketNumber}] Access your ticket: ${subjectStr}`;
      htmlContent = `
        <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
          <h2 style="font-size: 20px; font-weight: 600; margin-bottom: 8px;">Track Your Ticket (${escapeHtml(ticketNumber)})</h2>
          <p style="color: #666; margin-bottom: 16px;">Hi ${escapeHtml(customerName)}, your ticket has been created.</p>
          <p style="margin-bottom: 20px;">
            <a href="${escapeHtml(viewUrl)}" style="background-color: #111; color: #fff; padding: 10px 18px; border-radius: 4px; text-decoration: none; font-size: 13px;">
              View Ticket &amp; Reply
            </a>
          </p>
          <p style="font-size: 12px; color: #888;">Please keep this private link secure. Anyone with this link can view the thread.</p>
        </div>
      `;
    } else if (type === "TICKET_STAFF_REPLY") {
      emailSubject = `[${ticketNumber}] Update on your request: ${subjectStr}`;
      htmlContent = `
        <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
          <h2 style="font-size: 20px; font-weight: 600; margin-bottom: 8px;">New Reply on Ticket ${escapeHtml(ticketNumber)}</h2>
          <div style="background-color: #ffffff; border: 1px solid #e5e5e5; border-radius: 6px; padding: 16px; margin: 16px 0; font-size: 13px;">
            ${escapeHtml(bodyText)}
          </div>
          <p style="font-size: 12px; color: #888;">${escapeHtml(emailInfo.businessName)} Support</p>
        </div>
      `;
    } else if (type === "TICKET_RESOLVED") {
      emailSubject = `[${ticketNumber}] Resolved: ${subjectStr}`;
      htmlContent = `
        <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
          <h2 style="font-size: 20px; font-weight: 600; margin-bottom: 8px;">Ticket Resolved (${escapeHtml(ticketNumber)})</h2>
          <p style="color: #666; margin-bottom: 16px;">Hi ${escapeHtml(customerName)}, your ticket has been marked as resolved.</p>
          <p style="font-size: 13px; color: #666;">If your question is not fully resolved, you can reply within 14 days to reopen this ticket.</p>
          <p style="font-size: 12px; color: #888; margin-top: 24px;">${escapeHtml(emailInfo.businessName)} Support</p>
        </div>
      `;
    } else {
      // Alert / SLA / Support notifications
      emailSubject = `[Support Alert] ${ticketNumber}: ${subjectStr}`;
      htmlContent = `
        <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111; background-color: #faf9f6;">
          <h2 style="font-size: 18px; font-weight: 600; margin-bottom: 8px;">Ticket Notification (${escapeHtml(ticketNumber)})</h2>
          <p style="font-size: 13px; margin-bottom: 12px;">Customer: ${escapeHtml(customerName)} (${escapeHtml(String(payload.customerEmail || ""))})</p>
          <div style="background-color: #ffffff; border: 1px solid #e5e5e5; border-radius: 6px; padding: 16px; margin: 16px 0; font-size: 13px;">
            ${escapeHtml(bodyText)}
          </div>
        </div>
      `;
    }

    await resend.emails.send({
      from: emailInfo.from,
      replyTo: emailInfo.replyTo,
      to: recipientEmail,
      subject: emailSubject,
      html: htmlContent,
    });

    return { success: true };
  } catch (error) {
    console.error(`[Email] Failed to send ticket event email (${type}) to ${maskEmail(recipientEmail)}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}

export function formatIstDate(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(d);
}

export function buildWalletExpiryWarningEmailHtml(params: {
  amountPaise: number;
  expiresAt: Date | string;
  businessName: string;
  tagline?: string;
  walletUrl: string;
}): string {
  const formattedAmount = `₹${(params.amountPaise / 100).toFixed(2)}`;
  const formattedDate = formatIstDate(params.expiresAt);

  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; color: #111; line-height: 1.5;">
      <h2 style="font-size: 20px; font-weight: 600; margin-bottom: 8px;">Wallet Credit Expiring Soon</h2>
      <p style="color: #666; margin-bottom: 20px;">
        You have <strong>${escapeHtml(formattedAmount)}</strong> in your ${escapeHtml(params.businessName)} wallet that will expire on <strong>${escapeHtml(formattedDate)}</strong> (IST).
      </p>
      <p style="margin: 24px 0;">
        <a href="${escapeHtml(params.walletUrl)}" style="background-color: #111; color: #fff; text-decoration: none; padding: 10px 18px; border-radius: 4px; display: inline-block; font-size: 13px; font-weight: 500;">View Your Wallet →</a>
      </p>
      <p style="font-size: 12px; color: #888; text-align: center; margin-top: 24px;">
        ${escapeHtml(params.businessName)}${params.tagline ? ` — ${escapeHtml(params.tagline)}` : ""}
      </p>
    </div>
  `;
}

export async function sendWalletExpiryWarningEmail(params: {
  to: string;
  amountPaise: number;
  expiresAt: Date | string;
}) {
  if (!resend) {
    console.log(`[Email] RESEND_API_KEY is not set. Skipping wallet expiry warning email for ${maskEmail(params.to)}.`);
    return { success: false, reason: "No API Key" };
  }

  try {
    const emailInfo = await getEmailSenderInfo();
    const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");
    const walletUrl = `${siteUrl}/account/wallet`;
    const html = buildWalletExpiryWarningEmailHtml({
      amountPaise: params.amountPaise,
      expiresAt: params.expiresAt,
      businessName: emailInfo.businessName,
      tagline: emailInfo.tagline,
      walletUrl,
    });

    const subjectSuffix = emailInfo.businessName ? ` — ${emailInfo.businessName}` : "";
    const { data, error } = await resend.emails.send({
      from: emailInfo.from,
      to: params.to,
      replyTo: emailInfo.replyTo,
      subject: `Your Wallet Credit Expires Soon${subjectSuffix}`,
      html,
    });

    if (error) {
      console.error(`[Email] Failed to send wallet expiry warning to ${maskEmail(params.to)}:`, safeErrorSummary(error));
      return { success: false, error };
    }

    return { success: true, data };
  } catch (error) {
    console.error(`[Email] Failed to send wallet expiry warning to ${maskEmail(params.to)}:`, safeErrorSummary(error));
    return { success: false, error };
  }
}



