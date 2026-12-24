#!/bin/bash
echo "========================================="
echo "   QuizMaster - Pornire aplicatie"
echo "========================================="

# Check Node.js
if ! command -v node &> /dev/null; then
    echo "EROARE: Node.js nu este instalat!"
    echo "Descarca de la: https://nodejs.org"
    exit 1
fi

# Install dependencies if needed
if [ ! -d "node_modules/pyodide" ] || [ ! -d "node_modules/mssql" ]; then
    echo "Instalare dependente..."
    npm install || { echo "EROARE la instalare!"; exit 1; }
fi

echo ""
echo "Pornire server..."
echo "Profesor : http://localhost:3000/teacher.html  (doar de pe acest calculator; pentru acces de pe alt dispozitiv: TEACHER_PASSWORD=parola ./start.sh)"
echo "Elevi    : http://localhost:3000/student.html"
echo "(Dacă portul 3000 este blocat, serverul alege singur altul – adresa exactă apare mai jos.)"
echo ""
echo "Apasa CTRL+C pentru a opri serverul."
echo "========================================="

node server.js
