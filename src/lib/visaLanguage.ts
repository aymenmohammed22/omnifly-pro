export type VisaLangCode = "ar" | "tr" | "zh" | "hi" | "en";

export const VISA_LANGUAGE_OPTIONS: {
  code: VisaLangCode;
  labelAr: string;
  nativeLabel: string;
  flag: string;
  dir: "rtl" | "ltr";
}[] = [
  { code: "ar", labelAr: "العربية (AR)", nativeLabel: "العربية", flag: "🇸🇦", dir: "rtl" },
  { code: "tr", labelAr: "التركية (TR)", nativeLabel: "Türkçe", flag: "🇹🇷", dir: "ltr" },
  { code: "zh", labelAr: "الصينية (ZH)", nativeLabel: "中文", flag: "🇨🇳", dir: "ltr" },
  { code: "hi", labelAr: "الهندية (HI)", nativeLabel: "हिन्दी", flag: "🇮🇳", dir: "ltr" },
  { code: "en", labelAr: "الإنجليزية (EN)", nativeLabel: "English", flag: "🇺🇸", dir: "ltr" },
];

const ZH_PATTERNS = [
  "الصين", "صيني", "صينية", "صينيه", "china", "chinese", "prc", "beijing", "shanghai", "guangzhou", "中华人民共和国", "中国",
];
const TR_PATTERNS = [
  "تركيا", "تركي", "تركية", "تركيه", "turkey", "turkiye", "türkiye", "turkish", "ankara", "istanbul", "izmir", "türk",
];
const HI_PATTERNS = [
  "الهند", "هندي", "هندية", "هنديه", "india", "indian", "hindi", "delhi", "mumbai", "भारत",
];
const EN_PATTERNS = [
  "أمريكا", "امريكا", "أمريكي", "امريكي", "أمريكية", "امريكية", "الولايات المتحدة",
  "بريطانيا", "بريطاني", "بريطانية", "إنجلترا", "انجلترا", "إنجليزي",
  "كندا", "كندي", "أستراليا", "استراليا", "أسترالي", "نيوزيلندا",
  "أوروبا", "شنغن", "ألمانيا", "فرنسا", "إيطاليا", "إسبانيا", "سويسرا", "هولندا",
  "usa", "u.s.a", "u.s", "united states", "america", "american",
  "uk", "united kingdom", "britain", "british", "england", "english",
  "canada", "canadian", "australia", "australian", "schengen", "europe",
];
const AR_PATTERNS = [
  "اليمن", "يمني", "يمنية", "السعودية", "سعودي", "سعودية", "مصر", "مصري", "مصرية",
  "الإمارات", "إماراتي", "الكويت", "كويتي", "قطر", "قطري", "عمان", "عماني",
  "البحرين", "بحريني", "الأردن", "أردني", "العراق", "عراقي", "سوريا", "سوري",
  "لبنان", "لبناني", "فلسطين", "فلسطيني", "السودان", "سوداني", "ليبيا", "ليبي",
  "تونس", "تونسي", "الجزائر", "جزائري", "المغرب", "مغربي", "عربي",
  "yemen", "saudi", "egypt", "uae", "emirates", "kuwait", "qatar", "oman", "bahrain", "jordan", "iraq", "syria", "sudan", "arab",
];

function matchAny(val: string, list: string[]): boolean {
  const low = val.toLowerCase();
  return list.some((p) => low.includes(p.toLowerCase()));
}

export function detectLanguageFromText(value?: string | null): VisaLangCode | null {
  if (!value) return null;
  const text = String(value).trim();
  if (!text) return null;
  const up = text.toUpperCase();
  if (matchAny(text, ZH_PATTERNS) || up === "CN" || up === "CHN" || up === "ZH") return "zh";
  if (matchAny(text, TR_PATTERNS) || up === "TR" || up === "TUR") return "tr";
  if (matchAny(text, HI_PATTERNS) || up === "IN" || up === "IND" || up === "HI") return "hi";
  if (matchAny(text, AR_PATTERNS) || up === "SA" || up === "YE" || up === "AE" || up === "EG") return "ar";
  if (matchAny(text, EN_PATTERNS) || up === "US" || up === "USA" || up === "UK" || up === "GB" || up === "EN") return "en";
  return null;
}

export function detectLanguageFromNationality(
  nationality?: string | null,
  fallbackCountry?: string | null
): VisaLangCode {
  return detectLanguageFromText(nationality) || detectLanguageFromText(fallbackCountry) || "ar";
}

export function detectLanguageFromCountry(country?: string | null): VisaLangCode {
  return detectLanguageFromText(country) || "ar";
}

export function buildFrontendVisaWhatsAppMessage(p: {
  lang: VisaLangCode;
  recipientType: "customer" | "passenger" | "embassy" | "office" | "custom";
  templateType?: string;
  recipientName: string;
  passengerName: string;
  country: string;
  visaType: string;
  passportNo: string;
  applicationNo: string;
  issuedVisaNo?: string;
  status: string;
  rejectionReason?: string;
  embassyName?: string;
  officeName?: string;
  agencyName: string;
}): string {
  const { lang, recipientType, templateType = "status_update" } = p;
  const refNo = p.applicationNo || "---";
  const passNo = p.passportNo || "---";
  const vNo = p.issuedVisaNo || "";

  if (recipientType === "embassy") {
    const emb = p.embassyName || p.country || "Embassy";
    if (lang === "tr") {
      return `Sayın ${emb} Vize İşleri Yetkilileri 🏛️
Saygılarımızla, aşağıdaki vize başvuru dosyasının durumunu ve bilgilerini bilginize sunarız:
• Başvuru Sahibi (Yolcu): ${p.passengerName}
• Vize Türü: ${p.visaType} | Hedef Ülke: ${p.country}
• Pasaport No: ${passNo}
• Başvuru / Makbuz No: ${refNo}
• Güncel Durum: ${p.status}
Değerli iş birliğiniz için teşekkür ederiz.
Saygılarımızla, ${p.agencyName}`;
    }
    if (lang === "zh") {
      return `尊敬的 ${emb} 签证处官员 🏛️：
您好！兹向贵馆提交/跟进以下旅客的签证申请资料：
• 申请人姓名：${p.passengerName}
• 签证类型：${p.visaType} | 目的地国家：${p.country}
• 护照号码：${passNo}
• 申请/凭证编号：${refNo}
• 当前状态：${p.status}
感谢贵馆的大力支持与协助！
此致，${p.agencyName}`;
    }
    if (lang === "hi") {
      return `आदरणीय ${emb} वीज़ा अधिकारी महोदय 🏛️,
सादर नमस्कार! हम निम्नलिखित यात्री के वीज़ा आवेदन का विवरण आपकी सेवा में प्रेषित कर रहे हैं:
• यात्री का नाम: ${p.passengerName}
• वीज़ा प्रकार: ${p.visaType} | देश: ${p.country}
• पासपोर्ट संख्या: ${passNo}
• आवेदन / वाउचर संख्या: ${refNo}
• वर्तमान स्थिति: ${p.status}
आपके सहयोग के लिए हार्दिक धन्यवाद।
भवदीय, ${p.agencyName}`;
    }
    if (lang === "en") {
      return `Dear Visa Officers at ${emb} 🏛️,
Greetings from ${p.agencyName}. We kindly submit / follow up on the visa application details below:
• Applicant / Traveler: ${p.passengerName}
• Visa Type: ${p.visaType} | Country: ${p.country}
• Passport Number: ${passNo}
• Application / Voucher No.: ${refNo}
• Current Status: ${p.status}
Thank you for your continued cooperation and support.
Best regards, ${p.agencyName}`;
    }
    return `تحية طيبة سعادة مسؤولي شؤون التأشيرات في ${p.embassyName || "السفارة الموقرة"} 🏛️
نود الاستفسار ومتابعة المعاملة القنصلية الخاصة بالمسافر: ${p.passengerName}
نوع التأشيرة: ${p.visaType} | الدولة: ${p.country}
رقم الجواز: ${passNo}
رقم السند/المعاملة: ${refNo}
الحالة الحالية: ${p.status}
شاكرين ومقدرين حسن تعاونكم الدائم.
- ${p.agencyName}`;
  }

  if (recipientType === "office") {
    const off = p.officeName || p.recipientName || "Partner Office";
    if (lang === "tr") {
      return `Değerli İş Ortağımız ${off} 🤝
Aşağıdaki vize işlemi hakkında bilgi ve güncelleme rica ederiz:
• Vize Türü / Ülke: ${p.visaType} (${p.country})
• Yolcu Adı: ${p.passengerName}
• Pasaport No: ${passNo}
• İşlem No: ${refNo}
• Güncel Durum: ${p.status}
En kısa sürede geri dönüşünüzü bekleriz. Teşekkürler 🌟 — ${p.agencyName}`;
    }
    if (lang === "zh") {
      return `尊敬的合作伙伴 ${off} 🤝：
您好！关于以下签证业务进度，烦请确认并回复最新状态：
• 签证类型/国家：${p.visaType}（${p.country}）
• 旅客姓名：${p.passengerName}
• 护照号码：${passNo}
• 业务单号：${refNo}
• 当前状态：${p.status}
感谢您的支持与配合 🌟 — ${p.agencyName}`;
    }
    if (lang === "hi") {
      return `प्रिय साझेदार ${off} 🤝,
कृपया निम्नलिखित वीज़ा प्रक्रिया की अद्यतन स्थिति साझा करें:
• वीज़ा प्रकार / देश: ${p.visaType} (${p.country})
• यात्री का नाम: ${p.passengerName}
• पासपोर्ट संख्या: ${passNo}
• संदर्भ संख्या: ${refNo}
• वर्तमान स्थिति: ${p.status}
सहयोग के लिए धन्यवाद 🌟 — ${p.agencyName}`;
    }
    if (lang === "en") {
      return `Dear Partner ${off} 🤝,
Regarding the visa transaction below, please share the latest status update:
• Visa Type / Country: ${p.visaType} (${p.country})
• Traveler: ${p.passengerName}
• Passport No.: ${passNo}
• Reference No.: ${refNo}
• Current Status: ${p.status}
Thank you for your prompt cooperation 🌟 — ${p.agencyName}`;
    }
    return `أهلاً بشركائنا الأعزاء في ${off} 🤝
بخصوص معاملة ${p.visaType} للدولة: ${p.country}
اسم المسافر: ${p.passengerName}
رقم الجواز: ${passNo}
رقم المعاملة: ${refNo}
الحالة الحالية: ${p.status}
نرجو التكرم بموافاتنا بآخر التحديثات حيال هذه المعاملة.
شاكرين تعاونكم 🌟 — ${p.agencyName}`;
  }

  // Customer / passenger
  if (templateType === "new_application") {
    if (lang === "tr") {
      return `Sayın ${p.recipientName} 🌟
${p.country} (${p.visaType}) vize başvurunuz tarafımızca başarıyla kaydedilmiştir.
• Başvuru / Makbuz No: ${refNo}
• Yolcu: ${p.passengerName}
• Pasaport No: ${passNo}
• Durum: Ofiste hazırlık ve inceleme aşamasında.
Bizi tercih ettiğiniz için teşekkür ederiz — ${p.agencyName} ✈️`;
    }
    if (lang === "zh") {
      return `尊敬的 ${p.recipientName} 🌟：
您好！您的 ${p.country}（${p.visaType}）签证申请已成功受理登记：
• 凭证/申请单号：${refNo}
• 旅客姓名：${p.passengerName}
• 护照号码：${passNo}
• 当前进度：正在审核与准备资料中。
感谢您选择 ${p.agencyName} ✈️`;
    }
    if (lang === "hi") {
      return `प्रिय ${p.recipientName} 🌟,
${p.country} (${p.visaType}) के लिए आपका वीज़ा आवेदन सफलतापूर्वक दर्ज कर लिया गया है।
• आवेदन / वाउचर संख्या: ${refNo}
• यात्री का नाम: ${p.passengerName}
• पासपोर्ट संख्या: ${passNo}
• स्थिति: कार्यालय में समीक्षा और तैयारी के अधीन।
${p.agencyName} पर विश्वास करने के लिए धन्यवाद ✈️`;
    }
    if (lang === "en") {
      return `Dear ${p.recipientName} 🌟,
Your ${p.visaType} application for ${p.country} has been successfully registered.
• Application / Voucher No.: ${refNo}
• Traveler: ${p.passengerName}
• Passport No.: ${passNo}
• Status: Under preparation and review at our office.
Thank you for choosing ${p.agencyName} ✈️`;
    }
    return `السلام عليكم ورحمة الله وبركاته، الأخ/الأخت ${p.recipientName} المحترم/ة 🌟
تم بنجاح تسجيل واستلام طلب معاملة ${p.visaType} المتجهة إلى ${p.country}.
رقم السند المعتمد: ${refNo}
المسافر المعني: ${p.passengerName}
حالة الطلب: قيد التجهيز والمراجعة في المكتب.
شاكرين ثقتكم بوكالة ${p.agencyName} ✈️`;
  }

  if (templateType === "sent_to_embassy") {
    if (lang === "tr") {
      return `Sayın ${p.recipientName} ✈️
Yolcu (${p.passengerName}) adına hazırlanan ${p.country} vize başvurusu ve pasaport (${passNo}) Konsolosluğa / Büyükelçiliğe teslim edilmiştir.
• İşlem No: ${refNo}
Onay çıkar çıkmaz sizinle iletişime geçeceğiz 🌟 — ${p.agencyName}`;
    }
    if (lang === "zh") {
      return `尊敬的 ${p.recipientName} ✈️：
您好！旅客（${p.passengerName}，护照号：${passNo}）的 ${p.country} 签证申请材料已递交至使领馆审核。
• 申请编号：${refNo}
签证获批后我们将第一时间通知您 🌟 — ${p.agencyName}`;
    }
    if (lang === "hi") {
      return `प्रिय ${p.recipientName} ✈️,
यात्री (${p.passengerName}) का पासपोर्ट (${passNo}) और ${p.country} वीज़ा आवेदन दूतावास में जमा कर दिया गया है।
• आवेदन संख्या: ${refNo}
स्वीकृति मिलते ही हम आपको सूचित करेंगे 🌟 — ${p.agencyName}`;
    }
    if (lang === "en") {
      return `Dear ${p.recipientName} ✈️,
The passport (${passNo}) and ${p.country} visa application for (${p.passengerName}) have been submitted to the Embassy/Consulate.
• Reference No.: ${refNo}
We will notify you immediately once approved 🌟 — ${p.agencyName}`;
    }
    return `عزيزنا العميل ${p.recipientName} ✈️
نحيطكم علماً بأنه تم إرسال جواز السفر الخاص بالمسافر (${p.passengerName}) إلى السفارة/القنصلية لمعالجة تأشيرة ${p.country}.
رقم المعاملة: ${refNo}
سنقوم بإبلاغكم فور صدور الموافقة بإذن الله 🌟 — ${p.agencyName}`;
  }

  if (templateType === "approved") {
    if (lang === "tr") {
      return `Müjde Sayın ${p.recipientName}! 🎉
${p.country} (${p.visaType}) vizeniz başarıyla onaylanıp düzenlenmiştir!
• Yolcu: ${p.passengerName}
• Pasaport No: ${passNo}
${vNo ? `• Vize No: ${vNo}\n` : ""}Pasaportunuz ve vizeniz ofisimizden teslim alınmaya hazırdır.
İyi yolculuklar dileriz 🌍 — ${p.agencyName}`;
    }
    if (lang === "zh") {
      return `喜讯，尊敬的 ${p.recipientName}！🎉
您的 ${p.country}（${p.visaType}）签证已成功获批签发！
• 旅客姓名：${p.passengerName}
• 护照号码：${passNo}
${vNo ? `• 签证号码：${vNo}\n` : ""}您的护照与签证已准备就绪，欢迎随时联系我司领取。
祝您旅途愉快 🌍 — ${p.agencyName}`;
    }
    if (lang === "hi") {
      return `शुभ समाचार ${p.recipientName}! 🎉
आपका ${p.country} (${p.visaType}) वीज़ा सफलतापूर्वक जारी हो गया है!
• यात्री: ${p.passengerName}
• पासपोर्ट संख्या: ${passNo}
${vNo ? `• वीज़ा संख्या: ${vNo}\n` : ""}आपका पासपोर्ट और वीज़ा कार्यालय से प्राप्त करने के लिए तैयार हैं।
आपकी सुखद यात्रा की कामना करते हैं 🌍 — ${p.agencyName}`;
    }
    if (lang === "en") {
      return `Great news, ${p.recipientName}! 🎉
Your ${p.country} (${p.visaType}) visa has been successfully approved and issued!
• Traveler: ${p.passengerName}
• Passport No.: ${passNo}
${vNo ? `• Visa No.: ${vNo}\n` : ""}Your visa and passport are ready for collection at our office.
We wish you a pleasant journey 🌍 — ${p.agencyName}`;
    }
    return `بشرى سارة عزيزنا ${p.recipientName}! 🎉
تم بحمد الله وتوفيقه صدور تأشيرة ${p.country} بنجاح!
المسافر: ${p.passengerName}
${vNo ? `رقم التأشيرة: ${vNo}\n` : ""}التأشيرة وجواز السفر جاهزان للتسليم في مقر الوكالة.
نتمنى لكم رحلة ميمونة وموفقة مع ${p.agencyName} 🌍`;
  }

  if (templateType === "rejected") {
    const reason = p.rejectionReason || (lang === "ar" ? "وفق لوائح ومتطلبات السفارة" : "Per embassy regulations");
    if (lang === "tr") {
      return `Sayın ${p.recipientName} ⚠️
Yolcu (${p.passengerName}) için yapılan ${p.country} vize başvurusunun Konsolosluk tarafından reddedildiğini üzülerek bildiririz.
• Belirtilen Neden: ${reason}
Pasaport ve belgelerinizi teslim almak üzere ofisimizle iletişime geçmenizi rica ederiz — ${p.agencyName}`;
    }
    if (lang === "zh") {
      return `尊敬的 ${p.recipientName} ⚠️：
很遗憾通知您，旅客（${p.passengerName}）的 ${p.country} 签证申请未获使领馆批准。
• 原因说明：${reason}
请您联系我司取回护照及资料 — ${p.agencyName}`;
    }
    if (lang === "hi") {
      return `प्रिय ${p.recipientName} ⚠️,
हमें खेद है कि यात्री (${p.passengerName}) का ${p.country} वीज़ा आवेदन अस्वीकार कर दिया गया है।
• कारण: ${reason}
कृपया अपने दस्तावेज़ प्राप्त करने के लिए हमारे कार्यालय से संपर्क करें — ${p.agencyName}`;
    }
    if (lang === "en") {
      return `Dear ${p.recipientName} ⚠️,
We regret to inform you that the ${p.country} visa application for (${p.passengerName}) was declined.
• Reason: ${reason}
Please contact our office to collect your documents — ${p.agencyName}`;
    }
    return `عزيزنا العميل ${p.recipientName} ⚠️
نود إبلاغكم بأنه وردت إفادة برفض طلب تأشيرة ${p.country} للمسافر (${p.passengerName}) من قبل السفارة.
السبب الموضح: ${reason}
يرجى مراجعة إدارة الوكالة لاستلام المستندات ومتابعة الإجراءات — ${p.agencyName}`;
  }

  if (templateType === "delivered") {
    if (lang === "tr") {
      return `Sayın ${p.recipientName} 🤝
Yolcu (${p.passengerName}) adına düzenlenen pasaport ve ${p.country} vizesi başarıyla teslim edilmiştir.
Güvenli ve keyifli bir yolculuk dileriz ✈️🌟 — ${p.agencyName}`;
    }
    if (lang === "zh") {
      return `尊敬的 ${p.recipientName} 🤝：
旅客（${p.passengerName}）的护照及 ${p.country} 签证已顺利交付给您。
祝您一路平安顺遂 ✈️🌟 — ${p.agencyName}`;
    }
    if (lang === "hi") {
      return `प्रिय ${p.recipientName} 🤝,
यात्री (${p.passengerName}) का पासपोर्ट और ${p.country} वीज़ा सफलतापूर्वक सौंप दिया गया है।
आपकी सुरक्षित यात्रा की कामना करते हैं ✈️🌟 — ${p.agencyName}`;
    }
    if (lang === "en") {
      return `Dear ${p.recipientName} 🤝,
The passport and ${p.country} visa for (${p.passengerName}) have been successfully delivered.
We wish you a safe and pleasant journey ✈️🌟 — ${p.agencyName}`;
    }
    return `عزيزنا ${p.recipientName} 🤝
تم بنجاح تسليم جواز السفر والتأشيرة الخاصة بالمسافر (${p.passengerName}).
سعدنا بخدمتكم في وكالة ${p.agencyName}، ونتمنى لكم سفراً سعيداً وآمناً ✈️🌟`;
  }

  // status_update
  if (lang === "tr") {
    return `Merhaba Sayın ${p.recipientName} 🌟
${p.visaType} - ${p.country} vize işleminizle ilgili güncel bilgilendirme:
• Yolcu: ${p.passengerName}
• Pasaport No: ${passNo}
• Başvuru No: ${refNo}
• Güncel Durum: ${p.status}
Size hizmet vermekten mutluluk duyarız — ${p.agencyName} ✈️`;
  }
  if (lang === "zh") {
    return `您好，尊敬的 ${p.recipientName} 🌟：
现向您同步 ${p.country}（${p.visaType}）签证业务的最新进度：
• 旅客姓名：${p.passengerName}
• 护照号码：${passNo}
• 申请编号：${refNo}
• 当前状态：${p.status}
感谢您的信任与支持 — ${p.agencyName} ✈️`;
  }
  if (lang === "hi") {
    return `नमस्ते ${p.recipientName} 🌟,
आपके ${p.visaType} - ${p.country} वीज़ा आवेदन की अद्यतन जानकारी:
• यात्री: ${p.passengerName}
• पासपोर्ट संख्या: ${passNo}
• आवेदन संख्या: ${refNo}
• वर्तमान स्थिति: ${p.status}
आपकी सेवा में सदैव तत्पर — ${p.agencyName} ✈️`;
  }
  if (lang === "en") {
    return `Hello ${p.recipientName} 🌟,
Latest update regarding your ${p.visaType} - ${p.country} application:
• Traveler: ${p.passengerName}
• Passport No.: ${passNo}
• Reference No.: ${refNo}
• Current Status: ${p.status}
Always happy to serve you — ${p.agencyName} ✈️`;
  }
  return `السلام عليكم ورحمة الله وبركاته، عزيزنا ${p.recipientName} 🌟
نود إحاطتكم بآخر مستجدات معاملة ${p.visaType} - ${p.country} الخاصة بكم.
المسافر: ${p.passengerName}
الحالة الحالية: ${p.status}
نسعد دوماً بخدمتكم في وكالة ${p.agencyName} ✈️`;
}
