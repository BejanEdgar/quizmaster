// Limba interfeței elevului: română (implicit) sau rusă.
// Cheia este chiar textul românesc; întrebările, variantele și codul profesorului NU se traduc.
(function () {
  'use strict';
  const RU = {
    // conectare și așteptare
    'QuizMaster – Elev': 'QuizMaster – Ученик',
    'Conexiune pierdută – se reconectează... Răspunsurile tale sunt păstrate.': 'Соединение потеряно – переподключаемся... Твои ответы сохранены.',
    'Acest test se susține în ecran complet': 'Этот тест проходится в полноэкранном режиме',
    'Ieșirea din ecran complet sau din fereastra testului este înregistrată și vizibilă profesorului.': 'Выход из полноэкранного режима или из окна теста фиксируется и виден преподавателю.',
    'Intră în ecran complet': 'Включить полный экран',
    'Intră în sesiunea de test': 'Вход в тестовую сессию',
    'Numele tău': 'Твоё имя',
    'Ex: Ion Popescu': 'Напр.: Иван Попеску',
    'Codul sesiunii': 'Код сессии',
    'Intră în test →': 'Войти в тест →',
    'Se conectează...': 'Подключение...',
    'Introdu numele tău!': 'Введи своё имя!',
    'Codul trebuie să aibă 6 cifre!': 'Код должен состоять из 6 цифр!',
    'Eroare de conexiune.': 'Ошибка соединения.',
    'Salut, {0}!': 'Привет, {0}!',
    'Salut!': 'Привет!',
    'Ai intrat cu succes. Așteaptă ca profesorul să pornească testul...': 'Ты успешно вошёл. Дождись, пока преподаватель запустит тест...',
    'Cod sesiune:': 'Код сессии:',
    'Sesiunea nu este disponibilă.': 'Сессия недоступна.',
    'Testul nu are întrebări.': 'В тесте нет вопросов.',
    // test
    'Test – {0} întrebări': 'Тест – {0} {0:q}',
    'Schimbă tema (luminos / întunecat)': 'Сменить тему (светлая / тёмная)',
    'Schimbă limba': 'Сменить язык',
    'Finalizează testul': 'Завершить тест',
    'Trimite testul': 'Отправить тест',
    '✓ Trimite Testul': '✓ Отправить тест',
    'Se trimite...': 'Отправка...',
    '{0}/{1} răspunsuri': '{0}/{1} отвечено',
    'Mai ai {0} {0:left}': 'Осталось без ответа: {0}',
    '✓ Toate întrebările au răspuns!': '✓ На все вопросы есть ответ!',
    'Răspunde la toate întrebările și trimite testul.': 'Ответь на все вопросы и отправь тест.',
    'Mai ai {0} {0:left}. Trimiți testul?': 'Без ответа осталось: {0}. Отправить тест?',
    'Ai răspuns la toate întrebările. Trimiți testul?': 'Ты ответил на все вопросы. Отправить тест?',
    'Întrebarea {0}': 'Вопрос {0}',
    'Întrebarea {0} din {1}': 'Вопрос {0} из {1}',
    '{0} {0:pt}': '{0} {0:pt}',
    'Poți selecta mai multe răspunsuri': 'Можно выбрать несколько ответов',
    'Scrie răspunsul tău...': 'Напиши свой ответ...',
    'Scrie răspunsul tău detaliat...': 'Напиши развёрнутый ответ...',
    'Potrivește elementele din stânga cu cele din dreapta': 'Сопоставь элементы слева с элементами справа',
    // cod cu liste, ordonare, Da/Nu, zone pe imagine (vezi qextra.js)
    'Alege varianta corectă din fiecare listă.': 'Выбери правильный вариант в каждом списке.',
    '— alege —': '— выбери —',
    'Așază liniile în ordinea corectă.': 'Расположи строки в правильном порядке.',
    'Așază {0} linii în ordinea corectă. Nu toate liniile se folosesc.': 'Расположи {0} {0:row} в правильном порядке. Не все строки используются.',
    'Apasă pe o linie ca s-o adaugi; ordonează cu ↑ ↓ sau trăgând-o.': 'Нажми на строку, чтобы добавить её; меняй порядок кнопками ↑ ↓ или перетаскиванием.',
    'Linii disponibile': 'Доступные строки',
    'Trage fiecare bucată în spațiul potrivit, sau apasă pe bucată și apoi pe spațiu. Apasă pe o bucată pusă ca s-o scoți.': 'Перетащи каждый фрагмент в нужный пропуск или нажми на фрагмент, а затем на пропуск. Нажми на вставленный фрагмент, чтобы убрать его.',
    'Nu toate bucățile se folosesc.': 'Не все фрагменты используются.',
    'spațiu liber': 'пропуск',
    'Toate bucățile sunt puse.': 'Все фрагменты вставлены.',
    'Trage sau apasă liniile aici': 'Перетащи или нажми строки сюда',
    'Ordinea corectă': 'Правильный порядок',
    'Da': 'Да',
    'Nu': 'Нет',
    'Apasă pe zona corectă din imagine.': 'Нажми на правильную область изображения.',
    'Apasă pe toate zonele corecte din imagine.': 'Нажми на все правильные области изображения.',
    'ales corect': 'выбрано верно',
    'ales greșit': 'выбрано неверно',
    'zonă corectă neleasă': 'правильная область не выбрана',
    'Completează tot răspunsul, apoi verifică.': 'Заполни весь ответ, затем проверь.',
    // revizuire, grupe, timp suplimentar, mod Certiport
    'Revizuiește': 'Пересмотреть',
    'Marchează întrebarea ca s-o revezi înainte de trimitere': 'Отметь вопрос, чтобы вернуться к нему перед отправкой',
    'Revizuire înainte de trimitere': 'Проверка перед отправкой',
    'Apasă pe o întrebare ca să revii la ea.': 'Нажми на вопрос, чтобы вернуться к нему.',
    '{0} cu răspuns': 'с ответом: {0}',
    '{0} fără răspuns': 'без ответа: {0}',
    '{0} marcate': 'отмечено: {0}',
    'Verde = cu răspuns · punctat = fără răspuns ·': 'Зелёный = есть ответ · пунктир = без ответа ·',
    '= marcată pentru revizuire': '= отмечен для проверки',
    '← Înapoi la test': '← Вернуться к тесту',
    '✓ Trimite testul': '✓ Отправить тест',
    '— alege-ți numele —': '— выбери своё имя —',
    'Alege-ți numele din listă.': 'Выбери своё имя из списка.',
    'Profesorul ți-a dat încă {0} minute.': 'Преподаватель добавил тебе ещё {0} мин.',
    'Profesorul ți-a scăzut {0} minute din timp.': 'Преподаватель уменьшил твоё время на {0} мин.',
    'Profesorul a verificat întrebarea {0}: corect.': 'Преподаватель проверил вопрос {0}: верно.',
    'Profesorul a verificat întrebarea {0}: parțial corect.': 'Преподаватель проверил вопрос {0}: частично верно.',
    'Profesorul a verificat întrebarea {0}: greșit.': 'Преподаватель проверил вопрос {0}: неверно.',
    'Verificat de profesor.': 'Проверено преподавателем.',
    'Scor Certiport: {0}/1000 · ADMIS': 'Балл Certiport: {0}/1000 · СДАНО',
    'Scor Certiport: {0}/1000 · RESPINS (minim 700)': 'Балл Certiport: {0}/1000 · НЕ СДАНО (минимум 700)',
    'Profesorul te-a scos din sesiune. Răspunsurile tale salvate au fost trimise.': 'Преподаватель удалил тебя из сессии. Твои сохранённые ответы отправлены.',
    'Profesorul te-a scos din sesiune.': 'Преподаватель удалил тебя из сессии.',
    '— Selectează —': '— Выбери —',
    'Verifică răspunsul': 'Проверить ответ',
    'Verifică ✓': 'Проверить ✓',
    'Gata ✓': 'Готово ✓',
    'Următoarea →': 'Следующий →',
    'Sari peste': 'Пропустить',
    '{0} {0:skipped}': '{0} {0:skipped}',
    'Întrebări sărite': 'Пропущенные вопросы',
    'Acum răspunde la întrebările sărite': 'Теперь ответь на пропущенные вопросы',
    'Ai sărit peste {0} întrebări. Ele sunt așezate la final – răspunde-le acum.': 'Пропущено вопросов: {0}. Они перенесены в конец – ответь на них сейчас.',
    'Continuă →': 'Продолжить →',
    'All done!': 'Всё готово!',
    'Ai răspuns la toate întrebările. Apasă mai jos ca să trimiți testul.': 'Ты ответил на все вопросы. Нажми ниже, чтобы отправить тест.',
    // cod
    'Tabelele disponibile': 'Доступные таблицы',
    '↺ Resetează codul': '↺ Сбросить код',
    'Editor de cod': 'Редактор кода',
    'Text simplu': 'Обычный текст',
    'Scrie codul în editor, apoi apasă „Rulează codul” (sau Ctrl+Enter). Poți corecta și rula de câte ori vrei înainte de trimitere.': 'Напиши код в редакторе и нажми «Запустить код» (или Ctrl+Enter). До отправки можно исправлять и запускать сколько угодно раз.',
    'Scrie sau modifică codul direct în editor. Tab = indentare, Esc = ieși din editor. Codul tău se compară automat cu soluția profesorului; spațiile, indentarea și liniile goale în plus nu contează.': 'Пиши или изменяй код прямо в редакторе. Tab = отступ, Esc = выйти из редактора. Код автоматически сравнивается с решением преподавателя; лишние пробелы, отступы и пустые строки не учитываются.',
    'Scrie sau modifică codul direct în editor. Tab = indentare, Esc = ieși din editor. Codul tău este notat de profesor (nu se rulează automat).': 'Пиши или изменяй код прямо в редакторе. Tab = отступ, Esc = выйти из редактора. Код оценивает преподаватель (автоматически он не запускается).',
    'Liniile blocate nu pot fi modificate.': 'Заблокированные строки изменять нельзя.',
    'Linie blocată – nu poate fi modificată': 'Строка заблокирована – её нельзя изменить',
    'Liniile blocate din cod au fost modificate.': 'Заблокированные строки кода были изменены.',
    'Rulează codul': 'Запустить код',
    'Se rulează...': 'Выполняется...',
    'Rularea nu a reușit. Încearcă din nou.': 'Не удалось запустить. Попробуй ещё раз.',
    'Nu ești conectat. Încearcă din nou în câteva secunde.': 'Нет соединения. Попробуй снова через несколько секунд.',
    'Resetezi codul la varianta inițială? Modificările tale din această întrebare se pierd.': 'Вернуть исходный код? Твои изменения в этом вопросе будут потеряны.',
    '✓ Rezultat corect!': '✓ Верный результат!',
    '✗ Rezultat greșit. Corectează codul și rulează din nou.': '✗ Неверный результат. Исправь код и запусти снова.',
    'Rezultatul nu poate fi verificat automat; îl va nota profesorul.': 'Результат нельзя проверить автоматически; его оценит преподаватель.',
    '(programul nu a afișat nimic)': '(программа ничего не вывела)',
    'Rânduri afectate: {0}': 'Затронуто строк: {0}',
    '{0} {0:row}': '{0} {0:row}',
    '{0} {0:row} (se afișează {1})': '{0} {0:row} (показано {1})',
    '(fără nume)': '(без названия)',
    'Tabelul {0} după rulare': 'Таблица {0} после выполнения',
    // feedback
    '✓ Corect! +{0} {0:pt}': '✓ Верно! +{0} {0:pt}',
    '✗ Greșit · 0 din {0} {0:pt}': '✗ Неверно · 0 из {0} {0:ofpt}',
    'Parțial · {0} din {1} puncte': 'Частично · {0} из {1} {1:ofpt}',
    'Răspuns corect: {0}': 'Правильный ответ: {0}',
    'Perechi corecte: {0}': 'Правильные пары: {0}',
    'Codul tău nu coincide cu soluția profesorului.': 'Твой код не совпадает с решением преподавателя.',
    'Soluția profesorului': 'Решение преподавателя',
    'Verificarea nu a reușit. Încearcă din nou.': 'Не удалось проверить. Попробуй ещё раз.',
    'Verificarea nu a reușit.': 'Не удалось проверить.',
    'Potrivește toate perechile, apoi verifică.': 'Сопоставь все пары и затем проверь.',
    // imagini
    'Click pentru a mări': 'Нажми, чтобы увеличить',
    'Imagine': 'Изображение',
    'Imaginea {0} din {1}': 'Изображение {0} из {1}',
    'Micșorează (−)': 'Уменьшить (−)',
    'Micșorează': 'Уменьшить',
    'Mărește (+)': 'Увеличить (+)',
    'Mărește': 'Увеличить',
    'Potrivește în ecran (0)': 'По размеру экрана (0)',
    '⤢ Potrivește': '⤢ По размеру',
    'Mărime reală': 'Реальный размер',
    'Închide (Esc)': 'Закрыть (Esc)',
    'Închide': 'Закрыть',
    'Imaginea anterioară': 'Предыдущее изображение',
    'Imaginea următoare': 'Следующее изображение',
    'Rotița mouse-ului sau două degete = zoom · trage pentru a deplasa · dublu click = mărește': 'Колёсико мыши или два пальца = масштаб · перетаскивание = сдвиг · двойной щелчок = увеличить',
    // avertismente
    'Ieșirea din fereastra testului a fost înregistrată ({0}). Profesorul poate vedea aceste evenimente.': 'Выход из окна теста зафиксирован ({0}). Преподаватель видит эти события.',
    'Ieșirea din fereastra testului a fost înregistrată ({0} din {1} permise). Profesorul poate vedea aceste evenimente.': 'Выход из окна теста зафиксирован ({0} из {1} разрешённых). Преподаватель видит эти события.',
    'Timpul a expirat. Răspunsurile salvate au fost trimise automat.': 'Время истекло. Сохранённые ответы отправлены автоматически.',
    'Testul a fost predat automat: ai depășit numărul permis de ieșiri din fereastra testului.': 'Тест сдан автоматически: превышено допустимое число выходов из окна теста.',
    'Eroare: {0}': 'Ошибка: {0}',
    // sfârșit și rezultate
    'Sesiunea s-a terminat': 'Сессия завершена',
    'Profesorul a terminat sesiunea.': 'Преподаватель завершил сессию.',
    'Înapoi la pagina principală': 'На главную страницу',
    'Testul a fost deschis în altă fereastră.': 'Тест открыт в другом окне.',
    'Test finalizat!': 'Тест завершён!',
    'Răspunsurile tale au fost înregistrate.': 'Твои ответы сохранены.',
    'Răspunsurile tale au fost trimise.': 'Твои ответы отправлены.',
    'Felicitări!': 'Поздравляем!',
    'Bine, dar mai poți!': 'Хорошо, но можно лучше!',
    'Mai trebuie studiat': 'Нужно ещё подучить',
    'Test trimis!': 'Тест отправлен!',
    'Profesorul nu afișează rezultatele elevilor.': 'Преподаватель не показывает результаты ученикам.',
    'Profesorul a ales să afișeze doar scorul.': 'Преподаватель решил показывать только баллы.',
    'Recapitulare întrebări': 'Разбор вопросов',
    'Procentaj: {0}% (rotunjit)': 'Результат: {0}% (округлённо)',
    'exact {0}%': 'точно {0}%',
    'Întrebări: {0}': 'Вопросов: {0}',
    'Întrebările deschise vor fi notate de profesor, deci scorul poate crește.': 'Открытые вопросы оценит преподаватель, поэтому балл может вырасти.',
    'Parțial ({0}/{1}p)': 'Частично ({0}/{1} б.)',
    '{0}/{1}p': '{0}/{1} б.',
    '* Această întrebare este evaluată manual de profesor': '* Этот вопрос преподаватель проверяет вручную',
    'Nu s-a putut activa ecranul complet.': 'Не удалось включить полный экран.',
    'Ai obținut {0} din {1} puncte': 'Ты набрал {0} из {1} {1:ofpt}',
    'Procent exact: {0}%': 'Точный процент: {0}%',
    '✓ Corect': '✓ Верно',
    '✗ Greșit': '✗ Неверно',
    'Greșite ({0})': 'Неверные ({0})',
    'Parțial corecte ({0})': 'Частично верные ({0})',
    'Le notează profesorul ({0})': 'Проверит преподаватель ({0})',
    'Corecte ({0})': 'Верные ({0})',
    'Parțial': 'Частично',
    'Evaluat manual': 'Проверяет преподаватель',
    'Notat de profesor ({0}/{1}p)': 'Оценено преподавателем ({0}/{1} б.)',
    'Profesorul a evaluat răspunsurile tale.': 'Преподаватель оценил твои ответы.',
    'Răspunsul tău': 'Твой ответ',
    'Răspuns corect': 'Правильный ответ',
    'Codul tău': 'Твой код',
    'Soluția de referință a profesorului': 'Эталонное решение преподавателя',
    'Răspuns de referință al profesorului': 'Эталонный ответ преподавателя',
    'Adevărat': 'Верно',
    'Fals': 'Неверно',
    '(fără răspuns)': '(нет ответа)',
    '→ Corect: {0}': '→ Правильно: {0}',
    // mesaje trimise de server
    'Prea multe încercări. Așteaptă un minut.': 'Слишком много попыток. Подожди минуту.',
    'Introdu numele tău.': 'Введи своё имя.',
    'Codul este invalid sau sesiunea nu există.': 'Неверный код или сессия не существует.',
    'Așteaptă aprobarea profesorului': 'Дождись разрешения преподавателя',
    'Așteaptă aprobarea profesorului, {0}': 'Дождись разрешения преподавателя, {0}',
    'Numele acesta este deja folosit în sesiune, de pe alt dispozitiv. Profesorul trebuie să confirme că ești tu.': 'Это имя уже используется в сессии с другого устройства. Преподаватель должен подтвердить, что это ты.',
    'Anulează': 'Отмена',
    'Profesorul nu a permis reintrarea cu acest nume.': 'Преподаватель не разрешил войти под этим именем.',
    'A apărut o cerere nouă pentru acest nume.': 'Появился новый запрос для этого имени.',
    'Prea multe cereri de reintrare în așteptare. Încearcă peste un minut.': 'Слишком много ожидающих запросов на повторный вход. Попробуй через минуту.',
    'Testul cu acest nume a fost deja trimis.': 'Тест под этим именем уже отправлен.',
    'Conexiunea s-a întrerupt. Apasă din nou „Intră în test”.': 'Соединение прервалось. Снова нажми «Войти в тест».',
    'Testul asociat sesiunii nu mai există.': 'Тест этой сессии больше не существует.',
    'Ai trimis deja testul în această sesiune.': 'Ты уже отправил тест в этой сессии.',
    'Un elev cu acest nume este deja conectat. Dacă ești tu, reîncarcă pagina; altfel adaugă o inițială la nume.': 'Ученик с таким именем уже подключён. Если это ты, обнови страницу; иначе добавь к имени инициал.',
    'Eroare internă. Încearcă din nou.': 'Внутренняя ошибка. Попробуй ещё раз.',
    'Sesiunea nu mai este disponibilă.': 'Сессия больше недоступна.',
    'Ai trimis deja testul.': 'Ты уже отправил тест.',
    'Sesiunea s-a terminat.': 'Сессия завершена.',
    'Testul nu mai există.': 'Тест больше не существует.',
    'Eroare internă.': 'Внутренняя ошибка.',
    'Conexiune nevalidată.': 'Соединение не подтверждено.',
    'Conexiune nevalidată. Se reîncearcă...': 'Соединение не подтверждено. Повторная попытка...',
    'Cerere invalidă.': 'Неверный запрос.',
    'Răspuns invalid.': 'Недопустимый ответ.',
    'Răspunsuri invalide.': 'Недопустимые ответы.',
    'Testul nu este activ.': 'Тест не активен.',
    'Feedback-ul instant este dezactivat.': 'Мгновенная проверка отключена.',
    'Timpul a expirat.': 'Время истекло.',
    'Întrebare invalidă.': 'Недопустимый вопрос.',
    'Întrebarea a fost deja verificată.': 'Этот вопрос уже проверен.',
    'Această întrebare nu se verifică automat.': 'Этот вопрос не проверяется автоматически.',
    'Alege un răspuns înainte de verificare.': 'Выбери ответ перед проверкой.',
    'Eroare la verificare. Încearcă din nou.': 'Ошибка при проверке. Попробуй ещё раз.',
    'Scrie codul înainte de rulare.': 'Напиши код перед запуском.',
    'Codul anterior încă se rulează.': 'Предыдущий код ещё выполняется.',
    'Acest cod nu poate fi rulat.': 'Этот код нельзя запустить.',
    'Codul nu poate fi rulat acum. Anunță profesorul.': 'Сейчас запустить код нельзя. Сообщи преподавателю.',
    'Eroare la rulare. Încearcă din nou.': 'Ошибка при запуске. Попробуй ещё раз.',
    'Sesiune invalidă.': 'Недействительная сессия.',
    'Testul a fost deja trimis.': 'Тест уже отправлен.',
    'Eroare la trimitere. Încearcă din nou.': 'Ошибка при отправке. Попробуй ещё раз.',
    'Testul a fost deschis în altă fereastră. Folosește fereastra nouă.': 'Тест открыт в другом окне. Пользуйся новым окном.',
    'Profesorul a încheiat sesiunea. Răspunsurile tale salvate au fost trimise automat.': 'Преподаватель завершил сессию. Сохранённые ответы отправлены автоматически.',
    'Profesorul a încheiat sesiunea.': 'Преподаватель завершил сессию.',
    'Programul a fost oprit (operație nepermisă sau prea multă memorie).': 'Программа остановлена (запрещённая операция или слишком много памяти).',
    'Codul folosește o operație care nu este permisă.': 'Код использует запрещённую операцию.'
  };
  // mesaje de server care conțin un număr sau un nume
  const PATTERNS = [
    [/^Programul a depășit (\d+) secunde \(ciclu infinit\?\)\.$/, 'Программа выполнялась дольше {0} секунд (бесконечный цикл?).'],
    [/^Interogarea a depășit (\d+) secunde.*$/, 'Запрос выполнялся дольше {0} секунд.'],
    [/^Instrucțiunea „(.+)” nu este permisă în test\.$/, 'Инструкция «{0}» запрещена в тесте.'],
    [/^Tabelul (.+) după rulare$/, 'Таблица {0} после выполнения']
  ];
  const PLURALS = { // [română: 1, mai multe], [rusă: 1, 2–4, 5+]
    q: [['întrebare', 'întrebări'], ['вопрос', 'вопроса', 'вопросов']],
    pt: [['punct', 'puncte'], ['балл', 'балла', 'баллов']],
    ofpt: [['punct', 'puncte'], ['балла', 'баллов', 'баллов']],
    row: [['rând', 'rânduri'], ['строка', 'строки', 'строк']],
    left: [['întrebare fără răspuns', 'întrebări fără răspuns'], ['', '', '']],
    skipped: [['întrebare sărită', 'întrebări sărite'], ['вопрос пропущен', 'вопроса пропущено', 'вопросов пропущено']]
  };

  let lang = 'ro';
  try { if (localStorage.getItem('qm_lang') === 'ru') lang = 'ru'; } catch (e) { /* stocare indisponibilă */ }

  function plural(n, kind) {
    const forms = PLURALS[kind];
    if (lang === 'ro') return forms[0][n === 1 ? 0 : 1];
    if (!Number.isInteger(n)) return forms[1][1];
    const d = n % 10, h = n % 100;
    return forms[1][d === 1 && h !== 11 ? 0 : d >= 2 && d <= 4 && (h < 12 || h > 14) ? 1 : 2];
  }
  const num = v => (typeof v === 'number' ? v.toLocaleString(lang === 'ru' ? 'ru-RU' : 'ro-RO', { maximumFractionDigits: 4 }) : String(v));

  function t(key, ...args) {
    key = String(key ?? '');
    let text = key;
    if (lang === 'ru') {
      if (Object.prototype.hasOwnProperty.call(RU, key)) text = RU[key];
      else for (const [re, out] of PATTERNS) {
        const m = key.match(re);
        if (m) return out.replace(/\{(\d)\}/g, (_, i) => m[Number(i) + 1]);
      }
    }
    if (!args.length) return text;
    return text.replace(/\{(\d)(?::(\w+))?\}/g, (_, i, kind) => (kind ? plural(Number(args[i]), kind) : num(args[i])));
  }

  const escAttr = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  // element al cărui text se retraduce singur la schimbarea limbii
  function set(el, key, ...args) {
    if (!el) return;
    el.dataset.t = key;
    if (args.length) el.dataset.a = JSON.stringify(args); else delete el.dataset.a;
    el.textContent = t(key, ...args);
  }
  const html = (key, ...args) =>
    `<span data-t="${escAttr(key)}"${args.length ? ` data-a="${escAttr(JSON.stringify(args))}"` : ''}>${escAttr(t(key, ...args))}</span>`;

  function apply(root = document) {
    root.querySelectorAll('[data-t]').forEach(el => { // un data-a care nu e listă (alt scop) nu oprește traducerea
      let args = [];
      if (el.dataset.a) try { const v = JSON.parse(el.dataset.a); if (Array.isArray(v)) args = v; } catch { /* nu sunt argumente */ }
      el.textContent = t(el.dataset.t, ...args);
    });
    root.querySelectorAll('[data-tph]').forEach(el => { el.placeholder = t(el.dataset.tph); });
    root.querySelectorAll('[data-tt]').forEach(el => { el.title = t(el.dataset.tt); });
    root.querySelectorAll('[data-ta]').forEach(el => { el.setAttribute('aria-label', t(el.dataset.ta)); });
  }
  function syncButtons() {
    document.querySelectorAll('.lang-btn').forEach(b => { b.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-globe"/></svg> ' + (lang === 'ru' ? 'RO' : 'RU'); });
    document.documentElement.lang = lang;
    document.title = t('QuizMaster – Elev');
  }
  function toggle() {
    lang = lang === 'ru' ? 'ro' : 'ru';
    try { localStorage.setItem('qm_lang', lang); } catch (e) { /* alegerea rămâne doar în pagina curentă */ }
    apply();
    syncButtons();
  }

  window.QMI18n = { t, set, html, apply, toggle, syncButtons, get lang() { return lang; }, ru: RU };
})();
