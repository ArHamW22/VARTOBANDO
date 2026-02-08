const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const cors = require('cors');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

app.use(cors());
app.use(express.json());

let activePets = [];
const MAX_PETS = 100;
const seenServers = new Map();

const clients = new Set();

wss.on('connection', (ws) => {
    console.log('New client connected');
    clients.add(ws);
    
    cleanupExpired();
    
    ws.send(JSON.stringify({
        type: 'initial',
        pets: activePets
    }));
    
    ws.on('close', () => {
        console.log('Client disconnected');
        clients.delete(ws);
    });
    
    ws.on('error', (error) => {
        console.error('WebSocket error:', error);
        clients.delete(ws);
    });
});

function broadcast(data) {
    const message = JSON.stringify(data);
    clients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
            client.send(message);
        }
    });
}

function cleanupExpired() {
    const before = activePets.length;
    const now = Date.now();
    
    activePets = activePets.filter(pet => {
        if (pet.expiresAt <= now) {
            const serverKey = `${pet.jobId}_${pet.placeId}`;
            seenServers.delete(serverKey);
            return false;
        }
        return true;
    });
    
    const removed = before - activePets.length;
    if (removed > 0) {
        console.log(`Cleaned up ${removed} expired findings`);
    }
    
    return removed;
}

app.post('/api/found', (req, res) => {
    try {
        const { pets, jobId, placeId, timestamp } = req.body;
        
        if (!pets || !Array.isArray(pets) || pets.length === 0) {
            return res.status(400).json({ error: 'Invalid pets array' });
        }
        
        if (!jobId || !placeId) {
            return res.status(400).json({ error: 'Missing jobId or placeId' });
        }
        
        if (typeof jobId !== 'string' || typeof placeId !== 'string') {
            return res.status(400).json({ error: 'Invalid jobId or placeId format' });
        }
        
        const serverKey = `${jobId}_${placeId}`;
        
        if (seenServers.has(serverKey)) {
            const existingIndex = activePets.findIndex(
                p => p.jobId === jobId && p.placeId === placeId
            );
            
            if (existingIndex !== -1) {
                activePets[existingIndex].pets = pets;
                activePets[existingIndex].timestamp = timestamp || Date.now();
                activePets[existingIndex].expiresAt = Date.now() + (5 * 60 * 1000);
                
                console.log(`Updated finding: ${pets.length} pet(s) - JobId: ${jobId}`);
                
                return res.json({ 
                    success: true, 
                    message: 'Finding updated',
                    petsFound: pets.length,
                    updated: true
                });
            }
        }
        
        const finding = {
            id: Date.now() + Math.random(),
            pets: pets,
            jobId: jobId,
            placeId: placeId,
            timestamp: timestamp || Date.now(),
            expiresAt: Date.now() + (5 * 60 * 1000)
        };
        
        seenServers.set(serverKey, Date.now());
        
        activePets.unshift(finding);
        
        if (activePets.length > MAX_PETS) {
            const removed = activePets.splice(MAX_PETS);
            removed.forEach(pet => {
                const key = `${pet.jobId}_${pet.placeId}`;
                seenServers.delete(key);
            });
        }
        
        broadcast({
            type: 'new_finding',
            finding: finding
        });
        
        console.log(`New finding: ${pets.length} pet(s) - JobId: ${jobId}`);
        
        res.json({ 
            success: true, 
            message: 'Finding recorded',
            petsFound: pets.length,
            updated: false
        });
        
    } catch (error) {
        console.error('Error processing finding:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

app.get('/api/pets', (req, res) => {
    cleanupExpired();
    
    res.json({
        success: true,
        pets: activePets,
        count: activePets.length
    });
});

app.post('/api/clear', (req, res) => {
    activePets = [];
    seenServers.clear();
    broadcast({ type: 'cleared' });
    res.json({ success: true, message: 'All findings cleared' });
});

app.get('/health', (req, res) => {
    res.json({ 
        status: 'ok', 
        timestamp: Date.now(),
        activePets: activePets.length,
        connectedClients: clients.size,
        trackedServers: seenServers.size
    });
});

app.get('/', (req, res) => {
    res.json({
        service: 'Brainrot Pet Tracker API',
        version: '1.0.0',
        endpoints: {
            'POST /api/found': 'Submit new pet finding',
            'GET /api/pets': 'Get all active findings',
            'POST /api/clear': 'Clear all findings',
            'GET /health': 'Health check',
            'WS /': 'WebSocket for real-time updates'
        }
    });
});

setInterval(() => {
    const removed = cleanupExpired();
    
    if (removed > 0) {
        broadcast({
            type: 'cleanup',
            removed: removed
        });
    }
}, 30000);

const PORT = process.env.PORT || 3000;

server.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
    console.log(`📡 WebSocket server ready`);
    console.log(`🔍 Max findings: ${MAX_PETS}`);
});