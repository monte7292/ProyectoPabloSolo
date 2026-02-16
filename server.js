const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const http = require("http");
const { Server } = require("socket.io");
const os = require("os");
const path = require("path"); // <--- AÑADIDO: Necesario para las rutas de carpetas
const mysql = require('mysql2/promise'); // MySQL
require("dotenv").config();

const fs = require('fs'); // AÑADIDO: Para leer el archivo .sql

// MySQL Pool
const dbConfig = {
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASS || '',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    multipleStatements: true
};

// Crear pool inicialmente sin base de datos para poder crearla si no existe
let pool = mysql.createPool(dbConfig);

const DB_NAME = process.env.DB_NAME || 'guardias';

// Verificación de conexión SQL e Inicialización
(async () => {
    try {
        // 1. Intentar conectar y verificar/crear base de datos
        let connection = await pool.getConnection();
        console.log(`🟢 Conectado a MySQL en ${dbConfig.host}`);
        
        await connection.query(`CREATE DATABASE IF NOT EXISTS ${DB_NAME}`);
        await connection.query(`USE ${DB_NAME}`);
        connection.release();

        // 2. Recrear el pool apuntando ya a la base de datos correcta
        pool.end(); // Cerrar pool anterior
        pool = mysql.createPool({
            ...dbConfig,
            database: DB_NAME
        });

        // 3. Verificar tablas e inicializar datos
        connection = await pool.getConnection();
        
        try {
            const [rows] = await connection.query("SELECT count(*) as count FROM profesores");
            if (rows[0].count === 0) {
                console.log("⚠️ DB vacía. Ejecutando script SQL de inicialización...");
                const sqlPath = path.join(__dirname, 'public', 'archivoJSON', 'scriptsql.sql');
                if (fs.existsSync(sqlPath)) {
                    const sqlScript = fs.readFileSync(sqlPath, 'utf8');
                    await connection.query(sqlScript);
                    console.log("✅ Script SQL ejecutado correctamente. Datos insertados.");
                } else {
                    console.error("❌ No se encontró public/archivoJSON/scriptsql.sql");
                }
            } else {
                console.log(`ℹ️ La DB ya tiene ${rows[0].count} profesores.`);
            }
        } catch (err) {
            console.error("⚠️ Error verificando datos (o tabla no existe):", err.message);
            // Si la tabla no existe (error 1146), intentamos correr el script también
            if (err.code === 'ER_NO_SUCH_TABLE') {
                console.log("🛠️ Tablas no encontradas. Creando esquema desde script...");
                const sqlPath = path.join(__dirname, 'public', 'archivoJSON', 'scriptsql.sql');
                if (fs.existsSync(sqlPath)) {
                    const sqlScript = fs.readFileSync(sqlPath, 'utf8');
                    await connection.query(sqlScript);
                    console.log("✅ Esquema creado y datos insertados.");
                }
            }
        }
        connection.release();

    } catch (err) {
        console.error("🔴 Error conectando a MySQL:", err.message);
        console.log("💡 Sugerencia: Verifica que XAMPP/MySQL esté corriendo y las credenciales en .env sean correctas.");
    }
})();

const app = express();
const server = http.createServer(app);

app.use(cors());
const io = new Server(server, {
  cors: {
    origin: "*", 
    methods: ["GET", "POST"]
  }
});

app.use(express.json());

// ---------------------------------------------------------
// --- PARTE AÑADIDA: SERVIR ARCHIVOS ESTÁTICOS (HTML) ---
// ---------------------------------------------------------

// 1. Decimos que la carpeta "public" tiene la web
app.use(express.static(path.join(__dirname, 'public')));

// 2. Si entran a la raíz, enviamos el index.html
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ---------------------------------------------------------

// --- 1. MODELOS ---

const profesorSchema = new mongoose.Schema({
  codigo: { type: String, required: true, unique: true }, 
  nombre: { type: String, required: true },
  apellidos: { type: String, required: true },
}, { collection: 'profesores' });

const aulaSchema = new mongoose.Schema({
  codigo: { type: String, required: true, unique: true }, 
  nombre: { type: String, required: true }
}, { collection: 'aulas' });

const horarioSchema = new mongoose.Schema({
  profesor: { type: mongoose.Schema.Types.ObjectId, ref: 'Profesor', required: true },
  aula: { type: mongoose.Schema.Types.ObjectId, ref: 'Aula' }, 
  diaSemana: { type: String, enum: ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes'], required: true },
  hora: { type: String, enum: ['1º', '2º', '3º', '4º', '5º', '6º'], required: true },
  tipo: { type: String, enum: ['clase', 'guardia'], default: 'clase' } 
}, { collection: 'horarios' });

const ausenciaSchema = new mongoose.Schema({
  profesor: { type: mongoose.Schema.Types.ObjectId, ref: 'Profesor', required: true },
  fecha: { type: String, required: true }, 
  hora: { type: String, required: true },
  tarea: { type: String, default: "Sin tarea especificada" },
  grupo: { type: String, default: "General" }
}, { collection: 'ausencias' });

const Profesor = mongoose.model("Profesor", profesorSchema);
const Aula = mongoose.model("Aula", aulaSchema);
const Horario = mongoose.model("Horario", horarioSchema);
const Ausencia = mongoose.model("Ausencia", ausenciaSchema);

// --- 2. CONEXIÓN Y LOGS ---

app.use((req, res, next) => {
    const start = process.hrtime();
    res.on('finish', () => {
        const diff = process.hrtime(start);
        const timeMs = (diff[0] * 1e9 + diff[1]) / 1e6;
        console.log(`📡 [${req.method}] ${req.originalUrl} - Procesado en: ${timeMs.toFixed(3)} ms`);
    });
    next();
});

mongoose.connect(process.env.MONGO_URI || "mongodb://localhost:27017/guardiasDB")
  .then(() => {
    console.log("🟢 Conectado a MongoDB");
    inicializarDatos();

    const db = mongoose.connection;
    const watchAusencias = db.collection('ausencias').watch();
    
    watchAusencias.on('change', (change) => {
      console.log("🔔 Cambio en DB (Real-time):", change.operationType);
      io.emit("datos-actualizados"); 
    });
  })
  .catch(err => console.error(err));

let connectedUsers = 0;

io.on("connection", (socket) => {
  connectedUsers++;
  console.log("👤 Cliente conectado. Total:", connectedUsers);
  io.emit("usuarios-conectados", connectedUsers);

  socket.on("disconnect", () => {
    connectedUsers--;
    console.log("👤 Cliente desconectado. Total:", connectedUsers);
    io.emit("usuarios-conectados", connectedUsers);
  });
});

// --- 3. SEED DE DATOS ---
async function inicializarDatos() {
  try {
    const cuenta = await Profesor.countDocuments();
    if (cuenta > 0) return;

    console.log("🧹 Insertando datos de prueba...");
    
    const listaProfes = [
      { n: "Juan", a: "Martínez" }, { n: "Ana", a: "Soria" },
      { n: "Pedro", a: "Ramírez" }, { n: "Lucía", a: "Fernández" },
      { n: "Carlos", a: "Ruiz" }, { n: "Elena", a: "Gómez" },
      { n: "Miguel", a: "Torres" }, { n: "Sofia", a: "Díaz" },
      { n: "David", a: "Vázquez" }, { n: "Maria", a: "Jiménez" },
      { n: "Raúl", a: "Castro" }, { n: "Irene", a: "Molina" }
    ];
    
    let profesDB = [];
    for(let i=0; i < listaProfes.length; i++) {
      profesDB.push(await new Profesor({
        codigo: `P${i+100}`, nombre: listaProfes[i].n, apellidos: listaProfes[i].a
      }).save());
    }

    const aulasNombres = ["1º ESO A", "1º ESO B", "2º ESO A", "3º ESO A", "4º ESO B", "Bachillerato C", "Biblioteca", "Informática 1", "Gimnasio"];
    let aulasDB = [];
    for(let i=0; i<aulasNombres.length; i++) {
        aulasDB.push(await new Aula({ codigo: `A${i}`, nombre: aulasNombres[i] }).save());
    }

    // Generar Horarios (Guardias y Clases)
    // Alineamos con SQL: Jueves (dia 4) tendrá los mismos profesores que en SQL script
    // SQL: 1º(1,2), 2º(3,4), 3º(5,6), 4º(7,8), 5º(1,3), 6º(2,4)
    // Indices en profesDB: 0,1, 2,3, 4,5, 6,7
    
    const dias = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes'];
    const horas = ['1º', '2º', '3º', '4º', '5º', '6º'];
    
    // Mapeo específico para Jueves (índices de profesDB)
    const guardiasJueves = {
        '1º': [0, 1],
        '2º': [2, 3],
        '3º': [4, 5],
        '4º': [6, 7],
        '5º': [0, 2],
        '6º': [1, 3]
    };

    let c = 0;
    for (let d of dias) {
      for (let h of horas) {
        if (d === 'Jueves' && guardiasJueves[h]) {
            // Insertar guardias específicas para Jueves
            for (let idx of guardiasJueves[h]) {
                if(profesDB[idx]) {
                    await new Horario({ profesor: profesDB[idx]._id, diaSemana: d, hora: h, tipo: 'guardia' }).save();
                }
            }
        } else {
            // Lógica por defecto para otros días (generación cíclica simple)
            await new Horario({ profesor: profesDB[c % 12]._id, diaSemana: d, hora: h, tipo: 'guardia' }).save();
            await new Horario({ profesor: profesDB[(c + 1) % 12]._id, diaSemana: d, hora: h, tipo: 'guardia' }).save();
            await new Horario({ profesor: profesDB[(c + 2) % 12]._id, aula: aulasDB[c % 9]._id, diaSemana: d, hora: h, tipo: 'clase' }).save();
            c++;
        }
      }
    }
    console.log("🚀 Datos iniciales cargados correctamente.");
  } catch (error) { console.error("Error seed:", error); }
}

// --- 4. RUTAS API (MONGO) ---

app.get("/api/panel", async (req, res) => {
  try {
    let { diaSemana, fecha } = req.query; 

    // Calcular día de la semana si no viene, pero sí la fecha
    if (!diaSemana && fecha) {
        const dateObj = new Date(fecha);
        const dias = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
        diaSemana = dias[dateObj.getDay()];
    }

    const ausencias = await Ausencia.find({ fecha }).populate('profesor');
    const guardiasProgramadas = await Horario.find({ diaSemana, tipo: 'guardia' }).populate('profesor');

    const guardiasProcesadas = guardiasProgramadas.map(guardia => {
        const estaAusente = ausencias.some(ausencia => 
            ausencia.profesor._id.toString() === guardia.profesor._id.toString() && 
            ausencia.hora === guardia.hora
        );
        return {
            ...guardia.toObject(),
            status: estaAusente ? 'ausente' : 'disponible'
        };
    });

    res.json({ ausencias, guardias: guardiasProcesadas });
  } catch (error) {
    res.status(500).json({ error: "Error de servidor" });
  }
});

// --- 4.1 RUTAS API (SQL) ---

// Obtener Profesores (SQL)
app.get("/api/sql/profesores", async (req, res) => {
    try {
        const [rows] = await pool.query("SELECT * FROM profesores ORDER BY apellidos");
        // Mapeamos para mantener compatibilidad si es necesario, o enviamos tal cual
        // El frontend espera _id, pero podemos cambiarlo en el frontend a id
        res.json(rows);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Panel Principal (SQL)
app.get("/api/sql/panel", async (req, res) => {
    try {
        const { fecha } = req.query; // Esperamos formato YYYY-MM-DD
        
        // 1. Obtener Ausencias (Reportes)
        // Necesitamos unir con tabla profesores y grupos para tener los nombres
        const [ausenciasRows] = await pool.query(`
            SELECT r.id, r.hora_inicio as hora, r.tarea, r.fecha, 
                   p.id as prof_id, p.nombre as prof_nombre, p.apellidos as prof_apellidos,
                   g.nombre as grupo_nombre
            FROM reportes r
            JOIN profesores p ON r.profesor_id = p.id
            JOIN grupos g ON r.grupo_id = g.id
            WHERE r.fecha = ?
        `, [fecha]);

        // Formatear ausencias para que se parezca al objeto que espera el frontend
        const ausencias = ausenciasRows.map(row => ({
            _id: row.id, // Mapeamos id a _id para compatibilidad
            profesor: { _id: row.prof_id, nombre: row.prof_nombre, apellidos: row.prof_apellidos },
            hora: row.hora + 'º', // La DB tiene enteros (1), frontend espera "1º"
            tarea: row.tarea,
            grupo: row.grupo_nombre,
            fecha: row.fecha
        }));

        // 2. Obtener Guardias
        const [guardiasRows] = await pool.query(`
            SELECT g.id, g.hora, 
                   p.id as prof_id, p.nombre as prof_nombre, p.apellidos as prof_apellidos
            FROM guardias g
            JOIN profesores p ON g.profesor_guardia_id = p.id
            WHERE g.fecha = ?
        `, [fecha]);

        const guardias = guardiasRows.map(row => ({
            _id: row.id,
            profesor: { _id: row.prof_id, nombre: row.prof_nombre, apellidos: row.prof_apellidos },
            hora: row.hora + 'º',
            status: 'disponible', // Por defecto disponibles, ya filtraremos si están ausentes (aunque en este modelo SQL simplificado, si está en guardias es que está de guardia)
            fecha: row.fecha
        }));

        res.json({ ausencias, guardias });

    } catch (e) { 
        console.error(e);
        res.status(500).json({ error: e.message }); 
    }
});

// Crear Ausencia (SQL)
app.post("/api/sql/ausencias", async (req, res) => {
    try {
        console.log("📥 POST /api/sql/ausencias - Payload recibido:", req.body);

        const { profesor, grupo, hora, tarea, fecha } = req.body;
        // profesor viene como ID
        
        if (!profesor || !grupo || !hora || !fecha) {
             console.warn("⚠️ Faltan datos en la petición");
             return res.status(400).json({ error: "Faltan campos obligatorios" });
        }

        const [grupoRows] = await pool.query("SELECT id FROM grupos WHERE nombre = ?", [grupo]);
        let grupo_id;
        if (grupoRows.length > 0) {
            grupo_id = grupoRows[0].id;
        } else {
            console.log(`ℹ️ Grupo '${grupo}' no existe. Creándolo...`);
            const [resG] = await pool.query("INSERT INTO grupos (nombre) VALUES (?)", [grupo]);
            grupo_id = resG.insertId;
        }

        // Convertir hora "1º" a 1
        const horaInt = parseInt(hora);
        if (isNaN(horaInt)) {
             throw new Error(`Formato de hora inválido: ${hora}`);
        }

        console.log(`📝 Insertando reporte: ProfID=${profesor}, GrpID=${grupo_id}, Hora=${horaInt}, Tarea=${tarea}, Fecha=${fecha}`);

        await pool.query(`
            INSERT INTO reportes (profesor_id, grupo_id, hora_inicio, hora_fin, tarea, fecha)
            VALUES (?, ?, ?, ?, ?, ?)
        `, [profesor, grupo_id, horaInt, horaInt, tarea, fecha]);

        console.log("✅ Ausencia creada exitosamente en SQL");
        io.emit("datos-actualizados"); // NOTIFICAR A TODOS LOS CLIENTES
        res.json({ msg: "Ausencia creada (SQL)" });
    } catch (e) { 
        console.error("🔴 Error en POST /api/sql/ausencias:", e);
        res.status(500).json({ error: e.message }); 
    }
});

// Borrar Ausencia (SQL)
app.delete("/api/sql/ausencias/:id", async (req, res) => {
    try {
        await pool.query("DELETE FROM reportes WHERE id = ?", [req.params.id]);
        io.emit("datos-actualizados"); // NOTIFICAR A TODOS LOS CLIENTES
        res.json({ msg: "Ausencia eliminada (SQL)" });
    } catch (e) { res.status(500).json({ error: e.message }); }
});


app.post("/api/ausencias", async (req, res) => {
  try {
    const nuevaAusencia = new Ausencia(req.body);
    await nuevaAusencia.save();
    res.json({ msg: "Ok" });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete("/api/ausencias/:id", async (req, res) => {
  try {
    await Ausencia.findByIdAndDelete(req.params.id);
    res.json({ msg: "Ausencia eliminada" });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get("/api/profesores", async (req, res) => {
  const profes = await Profesor.find().sort({ apellidos: 1 });
  res.json(profes);
});

app.get("/api/reset", async (req, res) => {
    await Profesor.deleteMany({}); await Aula.deleteMany({}); await Horario.deleteMany({}); await Ausencia.deleteMany({});
    await inicializarDatos();
    res.json({ msg: "Reset completo" });
});

app.get("/api/excel/panel", async (req, res) => {
    try {
        const fecha = req.query.fecha || new Date().toISOString().split('T')[0];
        const externalUrl = "https://script.google.com/macros/s/AKfycbz6veJ_02mh-L1-LmzJTfQpFgUBHKKg3MN__4OQ_NHleaaS2gFz_Yy-CNwqDgNi5jQwzw/exec";

        const response = await fetch(externalUrl);
        if (!response.ok) {
            return res.status(502).json({ error: `Error obteniendo datos externos: ${response.status}` });
        }
        const payload = await response.json();

        const horaMap = {
            "1ª Hora": "1º",
            "2ª Hora": "2º",
            "3ª Hora": "3º",
            "4ª Hora": "4º",
            "5ª Hora": "5º",
            "6ª Hora": "6º"
        };

        const splitNombre = (full) => {
            if (!full || typeof full !== "string") return { nombre: "Desconocido", apellidos: "" };
            const parts = full.trim().split(/\s+/);
            const nombre = parts[0] || "";
            const apellidos = parts.slice(1).join(" ");
            return { nombre, apellidos };
        };

        const guardias = Array.isArray(payload.guardias) ? payload.guardias.flatMap(entry => {
            const hora = horaMap[entry.hora] || entry.hora;
            if (!horaMap[entry.hora]) return [];
            const profesores = Array.isArray(entry.profesores) ? entry.profesores : [];
            return profesores.map(nombreCompleto => ({
                profesor: splitNombre(nombreCompleto),
                hora,
                status: "disponible",
                fecha
            }));
        }) : [];

        const ausencias = Array.isArray(payload.faltas) ? payload.faltas.map((falta, idx) => {
            const hora = horaMap[falta.hora] || falta.hora;
            const profesor = splitNombre(falta.profesor);
            return {
                _id: `${fecha}-${idx}-${profesor.nombre}`,
                profesor,
                hora,
                tarea: "Sin tarea especificada",
                grupo: falta.aula || "",
                fecha
            };
        }).filter(a => ["1º","2º","3º","4º","5º","6º"].includes(a.hora)) : [];

        res.json({ guardias, ausencias });
    } catch (e) {
        console.error("🔴 Error en /api/excel/panel:", e);
        res.status(500).json({ error: e.message });
    }
});

// --- 5. START SERVER ---
const PORT = process.env.PORT || 3000;

function getLocalIp() {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        for (const iface of interfaces[name]) {
            if (iface.family === 'IPv4' && !iface.internal) {
                return iface.address;
            }
        }
    }
    return 'localhost';
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🚀 SERVIDOR LISTO`);
  console.log(`💻 Local:   http://localhost:${PORT}`);
  console.log(`📡 Red:     http://${getLocalIp()}:${PORT}`);
  console.log(`-------------------------------------------\n`);
});
