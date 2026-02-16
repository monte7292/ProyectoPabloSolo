const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const path = require('path');
const os = require('os');

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(cors());
app.use(express.json());

// Logger Global de Peticiones
app.use((req, res, next) => {
    console.log(`📡 [${new Date().toLocaleTimeString()}] ${req.method} ${req.originalUrl}`);
    next();
});

// MongoDB Connection
const MONGO_URI = "mongodb+srv://alopper2510_db_user:slNatHYw5BzYljwO@cluster0.kpwxfrz.mongodb.net/test?appName=Cluster0";

mongoose.connect(MONGO_URI)
    .then(() => console.log('🟢 Conectado a MongoDB Atlas (DB: test)'))
    .catch(err => console.error('🔴 Error conectando a MongoDB:', err));

// --- ESQUEMAS Y MODELOS (Copiados de server.js para compatibilidad) ---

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

// --- RUTAS API ---

// Servir la página HTML en la raíz
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'api.html'));
});

// 1. CRUD Profesores
app.get('/api/profesores', async (req, res) => {
    try {
        const profesores = await Profesor.find().sort({ apellidos: 1 });
        res.json(profesores);
    } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/api/profesores', async (req, res) => {
    try {
        const nuevo = new Profesor(req.body);
        await nuevo.save();
        res.status(201).json(nuevo);
    } catch (err) { res.status(400).json({ error: err.message }); }
});

app.put('/api/profesores/:id', async (req, res) => {
    try {
        const actualizado = await Profesor.findByIdAndUpdate(req.params.id, req.body, { new: true });
        res.json(actualizado);
    } catch (err) { res.status(400).json({ error: err.message }); }
});

app.delete('/api/profesores/:id', async (req, res) => {
    try {
        await Profesor.findByIdAndDelete(req.params.id);
        res.json({ message: 'Profesor eliminado' });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// 2. CRUD Ausencias
app.get('/api/ausencias', async (req, res) => {
    try {
        console.log('📥 GET /api/ausencias - Solicitado');
        const ausencias = await Ausencia.find().populate('profesor', 'nombre apellidos');
        console.log(`✅ ${ausencias.length} ausencias encontradas`);
        res.json(ausencias);
    } catch (err) { 
        console.error('🔴 Error GET /api/ausencias:', err);
        res.status(500).json({ error: err.message, stack: err.stack }); 
    }
});

app.post('/api/ausencias', async (req, res) => {
    try {
        const nueva = new Ausencia(req.body);
        await nueva.save();
        res.status(201).json(nueva);
    } catch (err) { res.status(400).json({ error: err.message }); }
});

app.put('/api/ausencias/:id', async (req, res) => {
    try {
        const actualizada = await Ausencia.findByIdAndUpdate(req.params.id, req.body, { new: true });
        res.json(actualizada);
    } catch (err) { res.status(400).json({ error: err.message }); }
});

app.delete('/api/ausencias/:id', async (req, res) => {
    try {
        await Ausencia.findByIdAndDelete(req.params.id);
        res.json({ message: 'Ausencia eliminada' });
    } catch (err) { res.status(500).json({ error: err.message }); }
});

// 3. Obtener Horarios (con profesor y aula poblados)
app.get('/api/horarios', async (req, res) => {
    try {
        const horarios = await Horario.find()
            .populate('profesor', 'nombre apellidos')
            .populate('aula', 'nombre codigo');
        res.json(horarios);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 4. Obtener Aulas
app.get('/api/aulas', async (req, res) => {
    try {
        const aulas = await Aula.find().sort({ nombre: 1 });
        res.json(aulas);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Helper para obtener IP local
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

// Start server
app.listen(PORT, '0.0.0.0', () => {
    console.log(`\n🚀 SERVIDOR API LISTO`);
    console.log(`💻 Local:   http://localhost:${PORT}`);
    console.log(`📡 Red:     http://${getLocalIp()}:${PORT}`);
    console.log(`-------------------------------------------\n`);
});
