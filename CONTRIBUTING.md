# المساهمة

- أوامر Messenger المعتمدة موجودة في `scripts/jibril/commands/`، ولكل أمر محول داخل `scripts/cmds/`.
- لا تضف أوامر غير جبريل إلى قائمة السماح في `bot/login/loadScripts.js`.
- يجب أن يتحقق كل أمر من المطور عبر طبقة `scripts/jibril/runtime.js`، وألا يرسل رفضاً للمستخدمين غير المصرح لهم.
- حافظ على فصل بيانات الجلستين، ولا تستخدم `account.txt` المشترك لمسارات تشغيل اللوحة.
- لا ترفع ملفات AppState أو أسرار البيئة أو مجلد `jibril-data`.
- نفّذ `npm test` و`npm run lint` قبل إرسال التغييرات.
