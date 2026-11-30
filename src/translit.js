'use strict';
// Arabic full name -> English username: first name + "." + third name (e.g. "علي حسن محمد" -> "ali.mohammed").
// Common Iraqi names use a dictionary (Arabic script has no short vowels, so letter-by-letter is only a fallback).

const NAMES = {
  'محمد': 'mohammed', 'احمد': 'ahmed', 'محمود': 'mahmoud', 'حامد': 'hamid', 'حميد': 'hameed', 'علي': 'ali',
  'حسن': 'hassan', 'حسين': 'hussein', 'حسنين': 'hasanain', 'عباس': 'abbas', 'جعفر': 'jaafar', 'كاظم': 'kadhim',
  'مهدي': 'mahdi', 'رضا': 'ridha', 'صادق': 'sadiq', 'باقر': 'baqir', 'هادي': 'hadi', 'عمر': 'omar', 'عثمان': 'othman',
  'ابراهيم': 'ibrahim', 'اسماعيل': 'ismail', 'يوسف': 'yousif', 'يعقوب': 'yaqoob', 'موسى': 'mousa', 'عيسى': 'issa',
  'يحيى': 'yahya', 'زكريا': 'zakaria', 'سليمان': 'sulaiman', 'داود': 'dawood', 'ادم': 'adam', 'نوح': 'nooh',
  'خالد': 'khalid', 'وليد': 'waleed', 'سعد': 'saad', 'سعيد': 'saeed', 'مصطفى': 'mustafa', 'مرتضى': 'murtadha',
  'مجتبى': 'mujtaba', 'منتظر': 'muntadher', 'مقتدى': 'muqtada', 'مؤمل': 'muammal', 'مؤيد': 'muayad', 'ماجد': 'majid',
  'مجيد': 'majeed', 'حيدر': 'haider', 'كرار': 'karrar', 'سجاد': 'sajjad', 'زيد': 'zaid', 'زين': 'zain',
  'ياسر': 'yasir', 'ياسين': 'yaseen', 'طه': 'taha', 'قاسم': 'qasim', 'جاسم': 'jasim', 'هاشم': 'hashim',
  'ناصر': 'nasir', 'نصر': 'nasr', 'منصور': 'mansour', 'فاضل': 'fadhil', 'فائق': 'faiq', 'فارس': 'faris',
  'فراس': 'firas', 'فيصل': 'faisal', 'رعد': 'raad', 'رائد': 'raed', 'رشيد': 'rasheed', 'سالم': 'salim',
  'سلمان': 'salman', 'صالح': 'salih', 'صلاح': 'salah', 'ضياء': 'dhiaa', 'طارق': 'tariq', 'عادل': 'adil',
  'عامر': 'amir', 'عمار': 'ammar', 'عماد': 'imad', 'عدنان': 'adnan', 'عصام': 'issam', 'عقيل': 'aqeel',
  'غانم': 'ghanim', 'غسان': 'ghassan', 'قيس': 'qais', 'كريم': 'kareem', 'لؤي': 'luay', 'ليث': 'laith',
  'مازن': 'mazin', 'مالك': 'malik', 'مثنى': 'muthanna', 'مهند': 'muhannad', 'نبيل': 'nabeel', 'نزار': 'nizar',
  'نوري': 'noori', 'هيثم': 'haitham', 'وسام': 'wisam', 'وائل': 'wael', 'ياس': 'yas', 'يونس': 'younis',
  'بشار': 'bashar', 'بشير': 'basheer', 'باسم': 'basim', 'جمال': 'jamal', 'جميل': 'jameel', 'جبار': 'jabbar',
  'جواد': 'jawad', 'حازم': 'hazim', 'حاتم': 'hatim', 'حمزة': 'hamza', 'خليل': 'khalil', 'رياض': 'riyadh',
  'زياد': 'ziyad', 'سامي': 'sami', 'سامر': 'samer', 'سرمد': 'sarmad', 'شاكر': 'shakir', 'صباح': 'sabah',
  'ضرغام': 'dhirgham', 'عبود': 'abood', 'عزيز': 'aziz', 'علاء': 'alaa', 'عون': 'aoun', 'فلاح': 'falah',
  'كامل': 'kamil', 'لطيف': 'lateef', 'محسن': 'muhsin', 'مسلم': 'muslim', 'منير': 'muneer', 'نجم': 'najm',
  'نعمة': 'nima', 'هاني': 'hani', 'هلال': 'hilal', 'هشام': 'hisham', 'يسار': 'yasar', 'امير': 'ameer',
  'انس': 'anas', 'اياد': 'iyad', 'ايمن': 'ayman', 'اسامة': 'osama', 'اكرم': 'akram', 'امجد': 'amjad',
  'اركان': 'arkan', 'ثامر': 'thamer', 'ثائر': 'thaer', 'جلال': 'jalal', 'حكيم': 'hakeem', 'راضي': 'radhi',
  'رحيم': 'raheem', 'شهاب': 'shihab', 'صفاء': 'safaa', 'ظافر': 'dhafer', 'عبد': 'abd', 'فؤاد': 'fuad',
  'لفته': 'lafta', 'مكي': 'makki', 'نايف': 'nayef', 'وهاب': 'wahab', 'حمودي': 'hamoodi', 'عواد': 'awad',
  'ابو': 'abu', 'نور': 'noor', 'مريم': 'maryam', 'فاطمة': 'fatima', 'زهراء': 'zahraa', 'زينب': 'zainab',
  'رقية': 'ruqaya', 'سكينة': 'sukaina', 'خديجة': 'khadija', 'عائشة': 'aisha', 'سارة': 'sara', 'هدى': 'huda',
  'هبة': 'hiba', 'اسراء': 'israa', 'اسماء': 'asmaa', 'اية': 'aya', 'ايات': 'ayat', 'الاء': 'alaa', 'دعاء': 'duaa',
  'رسل': 'rusul', 'رنا': 'rana', 'رشا': 'rasha', 'ريم': 'reem', 'سجى': 'saja', 'سرى': 'sura',
  'شهد': 'shahad', 'ضحى': 'dhuha', 'طيبة': 'taiba', 'غدير': 'ghadeer', 'فرح': 'farah', 'لمى': 'lama',
  'ليلى': 'layla', 'مروة': 'marwa', 'منى': 'muna', 'ميس': 'mais', 'نادية': 'nadia', 'نبأ': 'naba', 'نهى': 'nuha',
  'هالة': 'hala', 'وفاء': 'wafaa', 'ياسمين': 'yasmin', 'بتول': 'batool', 'تبارك': 'tabarak', 'حوراء': 'hawraa',
  'بنين': 'baneen', 'زهرة': 'zahra', 'سلمى': 'salma', 'شيماء': 'shaimaa', 'عذراء': 'athraa', 'كوثر': 'kawthar',
  'لبنى': 'lubna', 'ملاك': 'malak', 'منار': 'manar', 'ندى': 'nada', 'نوال': 'nawal', 'هند': 'hind', 'امل': 'amal',
  'اميرة': 'ameera', 'انعام': 'inaam', 'ايمان': 'iman', 'بشرى': 'bushra', 'جنان': 'jinan', 'حنان': 'hanan',
  'رحاب': 'rehab', 'سهى': 'suha', 'سناء': 'sanaa', 'صبا': 'saba', 'عبير': 'abeer', 'غادة': 'ghada', 'فاتن': 'faten',
  'لينا': 'lina', 'مها': 'maha', 'نسرين': 'nasreen', 'وئام': 'wiam', 'زهور': 'zuhoor', 'استبرق': 'istabraq',
  'سيف': 'saif', 'ستار': 'sattar', 'رزاق': 'razzaq', 'فرحان': 'farhan', 'بكر': 'bakr', 'سلام': 'salam',
  'حمد': 'hamad', 'عدي': 'udai', 'قصي': 'qusai', 'عبيد': 'ubaid', 'حسام': 'hussam', 'تحسين': 'tahseen',
  'نجاح': 'najah', 'خضير': 'khudhair', 'عبطان': 'abtan', 'جبر': 'jabr', 'حمزه': 'hamza', 'مزهر': 'mizher',
  'الهدى': 'alhuda', 'الدين': 'aldeen', 'جابر': 'jabir', 'دنيا': 'dunya', 'رغد': 'raghad', 'زبيدة': 'zubaida', 'سحر': 'sahar', 'شذى': 'shatha', 'علياء': 'alyaa',
};
// Second word of compound names: عبد الله / عبد الرحمن ...
const ABD_SUFFIX = {
  'الله': 'allah', 'الرحمن': 'alrahman', 'الرحيم': 'alraheem', 'الكريم': 'alkareem', 'العزيز': 'alaziz',
  'الحسين': 'alhussein', 'الحسن': 'alhassan', 'الزهراء': 'alzahraa', 'الامير': 'alameer', 'الرزاق': 'alrazzaq',
  'الجبار': 'aljabbar', 'الستار': 'alsattar', 'الغني': 'alghani', 'الهادي': 'alhadi', 'الوهاب': 'alwahab',
  'الرضا': 'alridha', 'الباقي': 'albaqi', 'الحميد': 'alhameed', 'المجيد': 'almajeed', 'السلام': 'alsalam',
  'القادر': 'alqadir', 'الصاحب': 'alsahib', 'العظيم': 'aladheem', 'الخالق': 'alkhaliq', 'الكاظم': 'alkadhim',
  'المهدي': 'almahdi', 'علي': 'ali', 'الجليل': 'aljaleel', 'اللطيف': 'allateef', 'الحليم': 'alhaleem',
};

const LETTERS = {
  'ا': 'a', 'ب': 'b', 'ت': 't', 'ث': 'th', 'ج': 'j', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'th', 'ر': 'r',
  'ز': 'z', 'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'dh', 'ط': 't', 'ظ': 'dh', 'ع': 'a', 'غ': 'gh', 'ف': 'f',
  'ق': 'q', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h', 'و': 'w', 'ي': 'y', 'ى': 'a', 'ة': 'a',
  'ء': '', 'ئ': 'e', 'ؤ': 'o', 'گ': 'g', 'چ': 'ch', 'پ': 'p', 'ڤ': 'v', 'ک': 'k', 'ی': 'y',
};

// Unify spelling variants: أ إ آ -> ا, strip diacritics/tatweel.
function normalize(s) {
  return String(s || '')
    .replace(/[ً-ْٰـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/\s+/g, ' ')
    .trim();
}

const VOWEL_LETTERS = 'اويىة';
function letterByLetter(word) {
  let out = '';
  const w = word.replace(/^ال/, 'al');
  // Two consonants at the start (فرحان, شنشول) almost always have a short "a" between them.
  const addA = w.length > 2 && !/^al/.test(w) && !VOWEL_LETTERS.includes(w[0]) && !VOWEL_LETTERS.includes(w[1]);
  for (let i = 0; i < w.length; i++) {
    const c = w[i];
    if (/[a-z0-9]/i.test(c)) { out += c.toLowerCase(); continue; }
    let t = LETTERS[c] ?? '';
    // و / ي between consonants are usually long vowels
    if (c === 'و' && i > 0 && i < w.length - 1) t = 'o';
    if (c === 'ي' && i > 0 && i < w.length - 1) t = 'i';
    if (c === 'ي' && i === w.length - 1) t = 'i';
    out += t;
    if (i === 0 && addA) out += 'a';
  }
  return out.replace(/(.)\1{2,}/g, '$1$1');
}

function wordToLatin(word) {
  const n = normalize(word);
  if (NAMES[n]) return NAMES[n];
  if (n.endsWith('ه') && NAMES[n.slice(0, -1) + 'ة']) return NAMES[n.slice(0, -1) + 'ة'];
  if (n.startsWith('عبد') && n.length > 3) {           // عبدالله written as one word
    const rest = n.slice(3);
    return 'abd' + (ABD_SUFFIX[rest] || ABD_SUFFIX['ال' + rest] || letterByLetter(rest));
  }
  return letterByLetter(n);
}

// Split a full name into name parts, keeping compound names (عبد الله, ابو بكر) together.
function nameParts(fullName) {
  const words = normalize(fullName).split(' ').filter(Boolean);
  const parts = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if ((w === 'عبد' || w === 'ابو') && words[i + 1]) {
      const next = words[++i];
      parts.push(w === 'عبد' ? 'abd' + (ABD_SUFFIX[next] || letterByLetter(next)) : 'abu' + wordToLatin(next));
    } else if (w.startsWith('ال') && w.length > 2 && parts.length) {
      parts[parts.length - 1] += wordToLatin(w);        // نور الهدى، سيف الدين: part of the previous name
    } else if (/^[a-z]/i.test(w)) {
      parts.push(w.toLowerCase().replace(/[^a-z0-9]/g, ''));
    } else {
      parts.push(wordToLatin(w));
    }
  }
  return parts.filter(Boolean);
}

// "علي حسن محمد جاسم" -> "ali.mohammed" (first + third; falls back to last part if fewer than three)
function usernameFromName(fullName) {
  const p = nameParts(fullName);
  if (!p.length) return '';
  const first = p[0];
  const third = p.length >= 3 ? p[2] : p[p.length - 1];
  const u = p.length === 1 ? first : `${first}.${third}`;
  return u.replace(/[^a-z0-9.]/g, '').slice(0, 40);
}

module.exports = { usernameFromName, nameParts };
