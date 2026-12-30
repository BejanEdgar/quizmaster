# 🎓 QuizMaster (v4)

Aplicație de teste interactive pentru elevi, similară cu Wayground/Testportal.

---

## ✅ Funcționalități

### Profesor
- Creare teste cu 12 tipuri de întrebări (inclusiv 5 în stil Certiport), reordonare cu ↑ ↓
- **Ordinea mapelor și a testelor** se schimbă cu mouse-ul: tragi o mapă peste altă mapă sau un test peste alt test (se așază înainte sau după, după jumătatea căsuței). Ordinea rămâne salvată; mapele noi apar la sfârșit, testele noi primele. Testul tras peste o mapă se mută în ea, ca până acum
- **Formatarea textului întrebării** cu butoanele **B / I / U** (bold, italic, subliniat; și Ctrl+B / Ctrl+I / Ctrl+U), lângă câmpul de puncte
  și butonul **`</>`** (stil cod, ca în editorul de Python: fundal închis, font monospace, indentare păstrată). Fără selecție transformă linia curentă (sau pornește un bloc nou pe linie goală); cu selecție, doar fragmentul. În bloc: **Tab** = 4 spații, **Enter** de două ori la sfârșit = ieși din bloc; încă o apăsare pe buton scoate stilul
- Pornire sesiuni cu **cod unic de 6 cifre**
- Monitoring în timp real (elevi conectați, scoruri, jurnal anti-fraudă)
- Alegerea **modului de afișare** (câte o întrebare pe pagină sau toate pe o pagină) și amestecare automată a întrebărilor și răspunsurilor (per elev, stabilă la reîncărcarea paginii)
- **Rezultate detaliate** per elev (răspunsuri, evenimente anti-fraudă) și per întrebare
- **Notare manuală** a întrebărilor deschise; elevul care are pagina de rezultate deschisă vede imediat punctajul nou (scorul, procentul și cardul întrebării se actualizează singure, inclusiv după o pierdere de rețea)
- Istoric al sesiunilor fiecărui test

### Elev
- Conectare cu nume + cod sesiune
- **Import test din fișier (PDF, DOCX, TXT)**: pe pagina „Testele mele” apasă **📄 Importă din fișier**. Aplicația analizează documentul (întrebări numerotate `1.` `2.` …, variante `a)` `b)` `c)` `d)`, inclusiv aranjate pe două coloane), păstrează textul și codul întocmai și îți arată o previzualizare. Dacă fișierul conține răspunsurile corecte (`Răspuns: b`, `Answer: b`, o listă „Răspunsuri / Answers: 1. b …”, sau varianta marcată cu ✓), ele sunt bifate automat; altfel (de ex. fișele tipărite pentru elevi) le bifezi tu în previzualizare, apoi apeși **Creează testul**. Funcționează local, fără internet; PDF-urile scanate (imagini) nu pot fi citite.
- **Export rezultate în Excel (.xlsx)** și **ștergerea sesiunilor vechi**: în 📋 Istoric, la fiecare sesiune apar butoanele **⬇️ Excel** și **🗑️**, iar sus **⬇️ Export toate (Excel)** pentru tot testul; aceleași butoane sunt și în pagina de rezultate. Fișierul are un tabel formatat (cap colorat, filtre, rând înghețat, procent colorat verde/galben/roșu) cu, pe elev: scor, procent, durată, motivul predării, încălcările de securitate și punctajul fiecărei întrebări. O sesiune în desfășurare nu poate fi ștearsă; ștergerea elimină și rezultatele elevilor ei (testul și întrebările rămân).
- **🤖 Asistent AI (doar pentru profesor)**: propune răspunsurile corecte. Îl găsești în trei locuri: (1) la **importul din fișier** – „Propune răspunsurile” completează sugestii pentru întrebările fără răspuns; (2) în editorul unui test – **🤖 Verifică răspunsurile cu AI** compară ce ai marcat cu ce propune AI-ul și îți permite să aplici propunerea; (3) în fereastra unei întrebări – **🤖 Propune răspunsul corect**. **AI-ul doar propune: nimic nu se salvează fără confirmarea ta**, iar sugestiile pot fi greșite (mai ales la întrebări grele sau cu cod). Configurare: butonul **🤖 Setări AI** de pe pagina „Testele mele”.
  - **Implicit: Ollama, model local** – gratuit, fără cont, fără cheie, fără internet; întrebările nu ies din calculator. Instalezi o dată Ollama de pe https://ollama.com și rulezi `ollama pull qwen2.5:7b` (≈4,7 GB, ≥8 GB RAM; pe un PC slab: `qwen2.5:3b`, mai puțin precis). Lasă Ollama pornit și apasă „Testează” în Setări AI.
  - **Opțional: Groq** sau orice serviciu compatibil OpenAI (LM Studio, OpenRouter …): alegi furnizorul în Setări AI și introduci cheia API (Groq cere cont gratuit). La serviciile online, întrebările sunt trimise către ele. Cheia se păstrează doar pe server (`data/ai-config.json`) și nu este trimisă niciodată în browser. Se pot folosi și variabilele `AI_PROVIDER`, `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY`.
- **Câte o întrebare pe pagină (slide)**, cu bara de jos „Întrebarea N din M”, butoanele **Sari peste** și **Următoarea** (activ după ce se răspunde). Întrebările sărite se mută la final, bara portocalie de jos arată „N întrebări sărite”, iar când elevul ajunge la ele apare ecranul „Acum răspunde la întrebările sărite”. După ultima întrebare apare ecranul **„All done!”** cu butonul „Trimite testul”. Poziția în test (inclusiv întrebările sărite) se păstrează la refresh. Profesorul poate alege și modul clasic, cu toate întrebările pe o pagină.
- **Mod întunecat (dark)** pe care elevul îl poate comuta oricând, inclusiv în timpul testului (buton în antet); alegerea se păstrează.
- Test cu toate întrebările afișate (scroll)
- Cronometru calculat de server (nu se resetează la reîncărcare)
- **Răspunsurile se salvează automat** pe server: refresh-ul, o pierdere de rețea sau încheierea sesiunii de către profesor nu mai duc la pierderea lucrării
- Rezultate după trimitere (complete / doar scor / ascunse, la alegerea profesorului)

### Feedback instant și punctaj proporțional
- **Feedback imediat pentru elev** (setare per test, activă implicit): după ce răspunde, întrebarea se colorează **verde** (corect), **roșu** (greșit) sau **galben** (parțial), cu mesaj „Corect +1 punct” / „Greșit” / „Parțial · 1 din 3 puncte”. În modul **o întrebare pe slide**, răspunsul NU se marchează la selectare: elevul apasă „Următoarea →” / „Gata ✓”, rezultatul (verde / roșu / galben) rămâne vizibil 1,3 secunde, apoi se trece automat mai departe (fără buton separat „Verifică răspunsul”). În modul „toate întrebările pe pagină” alegerea simplă și Adevărat/Fals se verifică imediat la click, iar la alegere multiplă, completare și potrivire apare butonul „Verifică răspunsul”. Întrebările deschise nu se verifică automat.
- **Răspunsul se blochează după verificare** (serverul ignoră orice modificare ulterioară, inclusiv la predare sau după reîncărcarea paginii). Răspunsul corect se arată elevului doar dacă profesorul a ales „rezultate complete”.
- **Punctaj proporțional la alegere multiplă:** `(corecte bifate − greșite bifate) / total corecte`, minim 0. Exemplu: 1 din 3 corecte → 1/3 din punctaj; 2 din 3 → 2/3; bifarea tuturor variantelor nu dă punctaj complet. La potrivire, punctajul este proporțional cu perechile corecte.
- **Rezultat final:** procentul rotunjit (de la ,5 în sus) și alături procentul exact (ex. „51% · exact 50,5868%”) plus punctele reale. Procentul exact apare și la profesor și în exportul Excel (coloana „Procent exact (%)”).

### Progres în timp real pentru profesor
- În monitorul sesiunii, fiecare elev are o coloană „Progres pe întrebări”: câte un pătrat pe întrebare — **verde** corect, **roșu** greșit, **galben** parțial, **albastru** întrebare deschisă (de notat), **gri** sărită, **gol** nerăspunsă — plus contoare (✓ ✗ ◐ ↷ ·) și scorul provizoriu („acum 2/6”).
- Se actualizează live, pe măsură ce elevul răspunde sau sare peste (profesorul vede corectitudinea chiar dacă elevul nu a apăsat „Verifică”). Un click pe elev afișează lista întrebărilor cu starea și punctele fiecăreia.
- După predare, aceleași informații apar în pagina de rezultate (pe cardul fiecărui elev), iar statisticile per întrebare numără și răspunsurile parțiale.
- Aceste date sunt trimise doar profesorului; elevul nu primește nimic în plus.

### Taskuri de cod (tip „Cod / Task”)
- Profesorul alege tipul **Cod / Task**, limbajul (**Python**, **MS SQL** sau **Text**) și scrie **codul inițial** într-un editor în stil VS Code (tema închisă, numere de linie, culori pentru comentarii/șiruri/cuvinte cheie, Tab = indentare). Opțional adaugă și o **soluție de referință**, vizibilă doar profesorului (și elevului după test, dacă rezultatele sunt „complete”).
- Elevul primește același editor, cu codul inițial deja scris, și îl modifică/completează direct în timpul testului. Poate reseta codul la varianta inițială; codul se salvează automat și revine după reîncărcarea paginii.
- Elevul apasă **▶ Rulează codul** (sau Ctrl+Enter), vede rezultatul și mesajul **corect / greșit**, poate corecta și rula din nou, apoi trimite testul. Verdictul apare doar dacă testul are „feedback instant” activ.
- Corect înseamnă **același rezultat** ca soluția de referință: la Python textul afișat cu `print`; la MS SQL rândurile returnate (ordinea contează doar dacă soluția are `ORDER BY`; numele coloanelor din SELECT nu contează), mesajele `PRINT` și starea tabelelor după rulare.
- Fără soluție de referință, întrebarea se notează manual. Dacă soluția Python nu afișează nimic, se compară textul codului, iar dacă diferă notează profesorul.
- La Python poți da date de intrare pentru `input()` (una pe linie). La MS SQL scrii scriptul cu tabelele și datele (îl vede și elevul). Cu **▶ Rulează soluția** verifici întrebarea înainte de test.
- Verificarea se face după rezultat, deci un elev poate scrie direct `print(55)`. Codul rămâne vizibil în rezultate.
- **Text:** răspuns scris ca text simplu (fără rulare, fără date de pregătire). Soluția este tot text și rămâne doar referință pentru profesor (și pentru elev după test, dacă rezultatele sunt „complete”); întrebarea se notează manual.
- Testele vechi cu alte limbaje funcționează ca înainte (fără rulare); dacă le editezi, limbajul devine Python sau MS SQL.

#### Python
Nu trebuie instalat nimic în plus: rulează în aplicație (Pyodide), într-un proces izolat, fără acces la fișierele calculatorului, cu limită de 5 secunde. Sunt disponibile doar bibliotecile standard care nu cer fișiere sau rețea.

#### MS SQL (o singură dată)
1. Instalează **SQL Server** (ediția Express sau Developer) și **SSMS**.
2. În SSMS: click dreapta pe server → *Properties → Security* → **SQL Server and Windows Authentication mode**.
3. În *SQL Server Configuration Manager*: *SQL Server Network Configuration → Protocols* → activează **TCP/IP**; la proprietăți, *IPAll → TCP Port* = `1433`. Repornește serviciul SQL Server.
4. Deschide `setup-mssql.sql` în SSMS, **schimbă parola** și rulează-l.
5. Copiază `mssql.config.example.json` ca `mssql.config.json` și pune aceeași parolă.

Fiecare rulare are loc într-o tranzacție anulată la final. Instrucțiunile `COMMIT`, `ROLLBACK`, `BEGIN TRAN`, `USE` și `WAITFOR` nu sunt permise. Folosește **numai** baza de test: aplicația șterge obiectele din ea.

### Tipuri de întrebări
| Tip | Descriere |
|-----|-----------|
| ⚪ Alegere simplă | O singură variantă corectă |
| ☑ Alegere multiplă | Mai multe variante corecte; punctaj proporțional |
| ⚖️ Adevărat / Fals | Răspuns binar |
| ✏️ Completare | Text liber; compararea ignoră majusculele și diacriticele (ș/ş, ț/ţ, ă, â, î) |
| 📝 Întrebare deschisă | Notată manual de profesor (0 puncte până la notare) |
| 💻 Cod / Task | Python sau MS SQL, rulat în aplicație; notat automat după rezultat |
| 🔗 Potrivire | Asociere coloane; coloana din dreapta este mereu amestecată |
| 🔽 Cod cu liste | Stil Certiport: cod cu liste derulante, scrise `[[corect\|greșit\|greșit]]` (prima variantă e cea corectă); punctaj proporțional pe liste |
| 🔢 Ordonare | Stil Certiport: elevul așază liniile de cod în ordine (opțional cu linii-capcană); punctaj proporțional pe poziții |
| ✋ Trage în spații | Stil Certiport (drag and drop): textul sau codul are spații scrise `[[răspuns]]`; elevul trage bucățile amestecate (plus bucăți-capcană opționale) în spații — pe telefon apasă bucata, apoi spațiul; punctaj proporțional pe spații. O listă Python care nu e spațiu se scrie `\[[1, 2]]` |
| ✅ Da / Nu | Stil Certiport: 2–10 afirmații, fiecare cu Da / Nu; punctaj proporțional |
| 🎯 Zone pe imagine | Stil Certiport (hot area): zone desenate pe o imagine, una sau mai multe corecte |

### Pregătire Certiport și lucrul cu clasa
- **🎓 Mod examen Certiport** (setările testului): fără feedback instant, 50 de minute dacă nu pui altă limită, scor din 1000 (admis de la 700) la elev, la profesor și în Excel
- **🚩 Revizuire**: elevul marchează întrebările nesigure; înainte de trimitere vede ecranul de revizuire și poate reveni la orice întrebare
- **🎲 Întrebări alese aleator**: fiecare elev primește N întrebări din toate (0 = toate)
- **⧉ Duplică** testul din cardul lui (titlu „(copie)”, aceeași mapă și setări)
- **⚙️ Setările testului se aleg la sesiune**: editorul testului conține doar titlul, descrierea și întrebările. Timpul, amestecarea, anti-frauda, afișarea rezultatelor etc. le alegi din **Sesiune Nouă → Setări test** (cât sesiunea e în așteptare); ele rămân memorate pentru acel test.
- **⏱ Cronometrul sesiunii** (când testul are limită de timp): în monitorul sesiunii, lângă status, se vede timpul general rămas. Dacă unii elevi au alt termen (au intrat mai târziu sau au primit +5 min), pe cronometru apare un cerculeț cu numărul lor; apasă pe cronometru ca să vezi lista cu timpul fiecăruia.
- **Analiza întrebărilor** la rezultate: ușoară / medie / grea, cât de bine separă elevii, greșeala cea mai frecventă
- **−10 / −5 / −3 și +3 / +5 / +10 min** pentru un singur elev, din monitorul live (doar la testele cu limită de timp). La scădere, elevului îi rămâne mereu cel puțin un minut, iar el vede un mesaj cu minutele scăzute.
- **Notare în timpul testului:** în monitorul live, la detaliile elevului, răspunsurile „de notat” (întrebări deschise, cod care nu se poate verifica automat) au butonul **Notează**. Fereastra arată răspunsul curent al elevului și soluția ta. Nota rămâne la predare, întrebarea i se blochează elevului, iar el vede doar „corect / parțial / greșit – verificat de profesor”. Dacă elevul a schimbat răspunsul între timp, vezi varianta nouă înainte de a nota.
- **Reintrare cu același nume de pe alt dispozitiv**: elevul vede „Așteaptă aprobarea profesorului”, iar profesorul primește un card „Cerere de reintrare” cu **Permite / Refuză**. De pe același browser (reîncărcare, filă nouă) reintră direct, ca înainte. Așa nimeni nu poate prelua testul unui coleg doar scriindu-i numele; ambele cazuri apar în evenimentele elevului.
- **⏻ Oprește aplicația** (bara laterală, jos): încheie sesiunile deschise (elevii își văd punctajul), salvează datele și oprește serverul și linkul online
- **👥 Grupe de elevi**: liste de nume; la o sesiune cu grupă, elevii își aleg numele din listă, iar evoluția fiecăruia apare în pagina grupei

---

### Import din Wayground (fostul Quizizz)
Toate testele create de tine în Wayground se pot aduce în QuizMaster, cu răspunsurile corecte, punctajele și imaginile:
1. **Importă din fișier** → trage butonul **QuizMaster ← Wayground** în bara de marcaje a browserului (o singură dată).
2. Pe **wayground.com → Biblioteca mea → Create de mine** (autentificat), apasă marcajul: pagina se derulează singură și se descarcă `wayground-teste-….json`. Pe pagina unui singur test, marcajul ia doar acel test.
3. **Importă din fișier** → alege fișierul → bifezi testele → **Importă**. Testele ajung în mapa „Wayground”.

Fișierul rămâne pe calculatorul tău; parola Wayground nu ajunge în QuizMaster. Testele **publice** se pot lua și din linkuri („Alte variante”).
Tipuri preluate: alegere simplă/multiplă, completare, potrivire, ordonare, liste (drop-down → „Cod cu liste”), drag-and-drop → „Trage în spații”, zone pe imagine (zonele sunt aproximative, verifică-le), întrebări deschise, desen/video/audio (ca deschise), texte de lectură (puse în fața întrebărilor lor). Sondajele și diapozitivele fără întrebare sunt sărite; tipurile fără echivalent rămân întrebări deschise, cu răspunsul ca referință.

### 🗂️ Banca de întrebări
În editorul testului, butonul **Banca de întrebări** caută în **toate testele** (textul întrebării, variantele, afirmațiile, codul și răspunsurile; fără să conteze diacriticele sau majusculele). Poți filtra după tip și după test, bifezi întrebările dorite (bifele rămân și când schimbi căutarea) și apeși **Copiază în test**: ele se adaugă la finalul testului, cu imagini, puncte și răspunsuri. Copia e independentă: dacă o modifici, originalul rămâne neschimbat.

### 🗑️ Coș de gunoi
Testele și întrebările șterse nu dispar imediat: ajung în **Coș de gunoi** (bara din stânga) și pot fi **restaurate timp de 30 de zile**. Un test revine cu întrebările, sesiunile și rezultatele lui; o întrebare revine în test exact pe locul ei. După 30 de zile se șterg definitiv, singure. Din coș poți și să ștergi definitiv un element sau să golești tot coșul. Datele coșului stau în `data/trash.db`.

### 💾 Exportă / Importă tot (mută datele pe alt calculator)
Datele stau doar pe calculatorul pe care rulează QuizMaster (folderul `data/`). Ca să ai aceleași teste și pe alt calculator, din bara din stânga alege **Exportă / Importă tot**:
- **Exportă tot** descarcă un singur fișier `.zip` cu toate testele, întrebările, mapele, grupele și imaginile (opțional și sesiunile cu rezultatele elevilor).
- **Importă tot**, pe celălalt calculator, are două moduri:
  - **Adaugă**: păstrează tot ce există acolo și adaugă doar testele, mapele și grupele care lipsesc. O mapă sau o grupă cu același nume nu se dublează. Ce există deja nu se schimbă.
  - **Înlocuiește tot**: calculatorul devine o copie exactă a fișierului. Înainte, datele de acolo se salvează automat în `data/backups/` (ultimele 5 copii), iar o astfel de copie se poate importa înapoi oricând.
- Importul nu se poate face cât timp o sesiune e deschisă.

### 🛟 Copie de rezervă automată
O dată pe zi, cât timp aplicația e pornită, QuizMaster salvează singur toate datele (teste, întrebări, mape, grupe, rezultate, imagini) în `data/backups/auto-AAAA-LL-ZZ.zip`. Se păstrează ultimele 5 copii. Copia nu se face cât timp elevii scriu un test (se reia automat după). Pentru restaurare: **Exportă / Importă tot** → **Importă tot** → alegi fișierul din `data/backups`. Pentru siguranță deplină, copiază din când în când acest folder și pe un stick sau în cloud.

### 🌐 Link public mai rapid (tuneluri în paralel)
`start-online.bat` pornește deodată două tuneluri Cloudflare (protocoalele http2 și quic) și îl păstrează pe primul a cărui adresă apare în DNS; celelalte se închid. Dacă Cloudflare întârzie, mai pornește încă unul (cel mult 4). Dacă rețeaua blochează Cloudflare sau serviciul nu publică linkuri, aplicația trece singură pe rețeaua locală.

## 🛡️ Securitate și anti-fraudă

### Ce se înregistrează (vizibil profesorului, live și în rezultate)
| Eveniment | Detalii |
|-----------|---------|
| Ieșire din fereastră (alt tab, alt-tab, minimizare) | momentul ieșirii, apoi revenirea cu **durata absenței**; elevul vede un avertisment la revenire |
| Click dreapta, copiere, decupare, lipire | **mereu raportate**; blocate doar dacă opțiunea e bifată |
| F12, Ctrl+Shift+I/J/C, Ctrl+U, Ctrl+S, Ctrl+P, Print Screen | raportate (și blocate unde browserul permite) |
| Panou DevTools deschis | euristic (dimensiunea ferestrei), doar informativ |
| Ieșire din ecran complet | dacă opțiunea „Cere ecran complet" e activă; elevul intră automat în ecran complet la conectare (click) și, dacă iese, i se cere să revină |
| Reîncărcare / reconectare pagină | informativ (nu e considerată încălcare) |

Opțiuni pe test: blocare click dreapta, blocare copiere/lipire, ecran complet, **predare automată după N ieșiri** din fereastră.

### Ce este protejat pe server
- Elevul **nu primește niciodată** răspunsurile corecte în timpul testului (nici în rețea/DevTools).
- Pagina și API-ul profesorului **nu sunt accesibile elevilor** (vezi mai jos).
- Evenimentele și predările sunt acceptate doar de la conexiunea proprie a elevului (nu pot fi falsificate pentru alt elev).
- Timpul este măsurat de server; după expirare (+15 s toleranță) se iau în calcul doar răspunsurile salvate automat.
- Un nume poate fi folosit o singură dată într-o sesiune: după predare, același elev nu poate relua testul.
- Cererile cross-site (CSRF / WebSocket hijacking) sunt respinse; încercările repetate de cod greșit sunt limitate.

> **Ecran complet:** browserele permit ecranul complet doar după un click al elevului, deci intrarea automată se face la apăsarea „Intră în test". După o reîncărcare a paginii sau dacă browserul refuză, elevul vede un buton de reintrare. Nu funcționează pe iPhone.

### Limite (important)
Un test într-un browser **nu poate fi securizat complet**. Un elev poate folosi alt dispozitiv (telefon), un al doilea monitor sau ajutor din exterior, iar detecția din browser poate fi ocolită de cineva priceput. Anti-fraudă oferă **descurajare și dovezi**, nu garanții. Pentru evaluări importante, combină-l cu supraveghere în sală.

---

## 🚀 Instalare și pornire

### Cerințe
- **Node.js** versiunea 22 sau mai nouă (LTS) → https://nodejs.org  (pe versiuni mai vechi aplicația poate porni, dar importul din PDF și conexiunea la SQL Server pot să nu funcționeze)

### Pași
```bash
cd quizmaster
npm install      # o singură dată
npm start        # sau start.bat (Windows) / ./start.sh (Linux/Mac)
```

- **Profesor:** http://localhost:3000/teacher.html
- **Elevi:**    http://localhost:3000/student.html

> Dacă portul 3000 este blocat de Windows (eroarea `EACCES`, des întâlnită când sunt instalate Hyper-V, WSL sau Docker) sau ocupat de alt program, serverul pornește **singur** pe alt port (3001, 3002, 8080…) și afișează adresele corecte. Linkurile din `start-clasa.bat` / `start-online.bat` folosesc automat portul real. Dacă QuizMaster rulează deja în altă fereastră, a doua copie nu pornește (ca să nu se strice datele).

---

## 🚦 Lansator: un singur loc pentru toate modurile

- **`QuizMaster.cmd`** (dublu-click, Windows): un meniu în care apeși **1** pentru doar acest calculator (`start.bat`), **2** pentru clasă (`start-clasa.bat`) **3** pentru online prin Cloudflare (`start-online.bat`) sau **7** pentru online prin zrok (`start-online-zrok.bat`). Serverul pornește în fereastra lui, iar pagina profesorului se deschide singură. Dacă QuizMaster rulează deja, lansatorul nu pornește a doua copie și îți oferă să deschidă pagina profesorului.
- **Pagina web `docs/index.html`** din rădăcina depozitului, lângă folderul `quizmaster/` (pentru GitHub Pages), are aceleași patru butoane **Pornește**. O pagină web nu poate rula programe pe calculator, așa că butoanele folosesc adresele `quizmaster:local`, `quizmaster:clasa`, `quizmaster:online` și `quizmaster:zrok`. Pe fiecare calculator le activezi o singură dată, din `QuizMaster.cmd` → **4** (doar pentru utilizatorul tău, fără drepturi de administrator). Le dezactivezi cu **5**.
- **Siguranță:** lansatorul (`launcher/qm-launch.ps1`) acceptă doar cele patru comenzi exacte și nu trimite nimic din adresă într-o linie de comandă. Modurile **Online** și **Online zrok** pornite din browser cer confirmare de fiecare dată. La primul clic browserul întreabă și el dacă deschide QuizMaster.
- **Dacă muți folderul aplicației**, apasă din nou **4** în `QuizMaster.cmd` din noul loc.
- **Calculatoare de la școală:** dacă administratorul a blocat scripturile PowerShell, butoanele și meniul nu pot porni lansatorul. Fișierele `start*.bat` merg în continuare cu dublu-click. Dacă Windows afișează „Windows a protejat computerul” pentru un fișier descărcat, alege **Mai multe informații → Rulează oricum** sau deblochează-l din Proprietăți.

### Aceleași teste pe toate calculatoarele (sincronizarea datelor)

Depozitul public conține doar codul. Datele (`data/`: teste, întrebări, imagini, rezultate) și parola profesorului se sincronizează printr-un **al doilea depozit, privat**, de exemplu `quizmaster-date`.

1. O singură dată, pe github.com/new: creezi `quizmaster-date`, **Private**, fără README.
2. Pe calculatorul care are deja datele: `QuizMaster.cmd` → **6** → Enter. Adresa e propusă automat. Datele se urcă.
3. Pe fiecare alt calculator: `QuizMaster.cmd` → **6** → Enter. Datele se descarcă. Ce era înainte în `data` pe acel calculator se mută alături, în `data-inainte-de-sincronizare-…`, ca să nu se piardă.
4. De atunci, la fiecare pornire din `QuizMaster.cmd` sau din pagina web, datele se **aduc** de pe GitHub. După ce oprești serverul (⏻ sau închiderea ferestrei), se **trimit** înapoi, împreună cu parola.

Ce face lansatorul în situațiile speciale:
- **Fără internet:** pornește cu datele de pe acel calculator și le trimite la următoarea pornire cu conexiune.
- **Date modificate pe două calculatoare deodată:** te întreabă pe care le păstrezi. Varianta respinsă rămâne pe GitHub, în ramura `rezerva/…`.
- **Depozit de date public:** refuză să trimită datele acolo.

Folosește aplicația pe un singur calculator odată. Copiile de rezervă automate (`data/backups`) nu se urcă, pentru că Git păstrează oricum tot istoricul. Pentru sincronizare e nevoie de [Git](https://git-scm.com) pe fiecare calculator.

### Publicare pe GitHub și GitHub Pages

1. Verifică înainte de primul `git push` că nu urci date: `.gitignore` exclude deja `data/` (teste, rezultate, copii de rezervă), `teacher-password.txt`, `mssql.config.json`, `tools/`, `node_modules/` și jurnalele. Rulează `git status` și uită-te că niciunul din ele nu apare.
2. Pe GitHub: **Settings → Pages → Build and deployment → Deploy from a branch**, ramura `main`, folderul **`/docs`** → **Save**. După un minut, lansatorul e la `https://NUMELE-TĂU.github.io/NUMELE-DEPOZITULUI/`.
3. Folderul `docs/` stă în rădăcina depozitului, nu în `quizmaster/`, pentru că GitHub Pages acceptă doar `/docs` sau rădăcina. Pe GitHub Pages se publică doar pagina lansatorului. Aplicația propriu-zisă (Node.js) rulează tot pe calculatorul tău, iar datele rămân acolo.
4. `.gitattributes` păstrează fișierele `.cmd`, `.bat` și `.ps1` cu terminații Windows și `.sh` cu terminații Linux, indiferent de calculatorul de pe care se descarcă depozitul.

## 🏫 Pornire pentru clasă, un singur click (fără tunel)

Dublu-click pe **`start-clasa.bat`** (Windows) sau `./start-clasa.sh`. Pornește serverul și afișează linkul pentru elevi cu IP-ul calculatorului (`http://IP:3000/student.html`) și parola pentru profesor. Elevii trebuie să fie în aceeași rețea/Wi-Fi. Dacă nu se deschide, permite „Node.js” în Windows Firewall (rețele private).

---

## 🌍 Online cu un singur click (elevi din orice rețea)

Dublu-click pe **`start-online.bat`** (Windows) sau rulează **`./start-online.sh`** (Linux/Mac).
Scriptul pornește serverul și un tunel gratuit Cloudflare (fără cont, fără IP, fără porturi deschise), apoi afișează:

- linkul pentru **elevi** (`https://…trycloudflare.com/student.html`),
- linkul și **parola** pentru profesor (parola se generează o dată și se salvează în `teacher-password.txt`; o poți schimba editând fișierul).

Pagina profesorului se deschide singură prin linkul public. Creează sesiunea și apasă **„Copiază URL”**: linkul copiat conține deja codul.

- Linkul se schimbă la fiecare pornire; ține fereastra deschisă cât ține testul.
- Prima dată se descarcă automat `cloudflared` (~30 MB) în folderul `tools/`.
- MS SQL și Ollama continuă să funcționeze, fiindcă serverul rulează pe calculatorul tău.

### 🔗 Online zrok: același link la fiecare pornire

Dublu-click pe **`start-online-zrok.bat`** (sau `QuizMaster.cmd` → **7**, sau butonul **Online zrok** din pagina web; pe Linux/Mac `./start-online-zrok.sh`). Funcționează ca modul Online, dar prin [zrok](https://zrok.io) (gratuit):

- Linkul pentru elevi este **fix**, de forma `https://NUME.shares.zrok.io/student.html`, și rămâne același la fiecare pornire.
- Dacă internetul cade sau zrok.io repornește, legătura se **reface singură**, cu același link; elevii se reconectează automat.
- **O singură dată pe fiecare calculator:** îți faci un cont gratuit pe [myzrok.io](https://myzrok.io) (se deschide singur), copiezi „account token” (iconița zrok din stânga → butonul verde „CLICK HERE TO GET STARTED!”) și îl lipești în fereastra serverului. Tokenul e secret, ca o parolă; zrok îl păstrează în profilul tău de Windows (`.zrok2`), nu în folderul aplicației.
- **Numele linkului** îl alegi la prima pornire (sau apeși Enter pentru unul propus). Se salvează în `data/zrok-name.txt`, deci cu sincronizarea activă (**6**) ai același link pe toate calculatoarele. Ca să alegi alt nume, șterge fișierul.
- Prima dată se descarcă automat `zrok` (~35 MB, versiune fixă, verificată prin amprentă SHA-256) în `tools/`.
- Planul gratuit permite 10 GB de trafic pe zi. La prima intrare (o dată pe săptămână) zrok le arată elevilor o pagină de avertizare cu un buton de continuare; dispare dacă adaugi un card în contul myzrok.io (planul rămâne gratuit).
- La oprire (⏻, CTRL+C sau închiderea ferestrei) linkul se eliberează. Dacă a rămas ținut de o pornire închisă brusc, următoarea pornire îl eliberează singură.
- Modul **Online** (Cloudflare) rămâne neschimbat; alegi oricând pe care îl folosești.

---

## 🔐 Accesul profesorului

| Mod | Cum se pornește | Cine are acces la `/teacher.html` și la API |
|-----|-----------------|---------------------------------------------|
| **Implicit** | `npm start` | doar calculatorul pe care rulează serverul (localhost) |
| **Cu parolă** | `TEACHER_PASSWORD=parola_ta npm start` | oricine știe parola, de pe orice dispozitiv |

Pe Windows (CMD): `set TEACHER_PASSWORD=parola_ta && npm start`

Dacă pui aplicația în spatele unui proxy invers, **setează obligatoriu `TEACHER_PASSWORD`** (altfel toate cererile par venite de pe localhost).

---

## 📖 Ghid rapid de utilizare

### Profesor
1. Deschide **http://localhost:3000/teacher.html**
2. **+ Test Nou** → titlu → adaugă întrebări
3. Setează opțiunile (amestec, cronometru, anti-fraudă, afișarea rezultatelor) → **💾 Salvează**
4. **▶ Sesiune Nouă** și împarte codul sau URL-ul elevilor
5. **▶ Pornește Testul** când sunt conectați
6. Monitorizează live; **■ Termină Sesiunea** trimite automat răspunsurile salvate ale celor care nu au predat
7. **📊 Rezultate** → apasă pe un elev pentru răspunsuri, evenimente și notarea întrebărilor deschise

> Cât timp o sesiune este activă, testul nu poate fi modificat sau șters.

### Elev
1. Deschide **http://IP-profesor:3000/student.html** (sau linkul cu cod)
2. Introdu numele și codul, așteaptă startul
3. Răspunde (în modul slide: **Următoarea** / **Sari peste**, iar la final **Trimite testul**; în modul clasic: **✓ Trimite Testul**)
4. Dacă pagina se închide sau reîncarcă, reintră cu același link: lucrarea continuă de unde a rămas

---

## 🌐 Utilizare în rețea

1. Află IP-ul calculatorului profesorului (Windows: `ipconfig`; Linux/Mac: `ip addr`)
2. Elevii accesează `http://192.168.1.100:3000/student.html` (IP-ul tău)
3. Profesorul rămâne pe `http://localhost:3000/teacher.html` pe același calculator (sau folosește `TEACHER_PASSWORD` pentru acces de pe alt dispozitiv)

---

## 📁 Structura fișierelor

```
quizmaster/
├── server.js          ← Server (Node.js + Express + Socket.io)
├── data/              ← Baza de date (NeDB, creată automat)
├── package.json
├── public/
│   ├── teacher.html   ← Interfața profesorului
│   └── student.html   ← Interfața elevului
├── QuizMaster.cmd     ← Lansator: meniu 1 / 2 / 3 (+ activarea butoanelor din pagina web)
├── launcher/qm-launch.ps1 ← Pornește modul ales și sincronizează datele (meniu + pagina web)
├── start.bat          ← Pornire Windows
├── start.sh           ← Pornire Linux/Mac
└── README.md
```

## ⚙️ Configurare avansată

```bash
PORT=8080 node server.js        # alt port
```

**Resetarea bazei de date:** oprește aplicația și șterge folderul `data/`.

**Date vechi (v3):** folderul `data/` din v3 este compatibil; copiază-l în folderul noii versiuni.
