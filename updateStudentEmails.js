import mongoose from 'mongoose';

// Same URI as server.js
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/timetable-management';

// Minimal User schema matching existing collection
const UserSchema = new mongoose.Schema({
  id: { type: Number, required: true, unique: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  name: { type: String, required: true },
  role: { type: String, required: true },
  className: { type: String },
  teacherId: { type: Number },
});

const User = mongoose.model('User', UserSchema);

async function run() {
  try {
    await mongoose.connect(MONGODB_URI);
    console.log('Connected to MongoDB');

    const updates = [
      { id: 100, email: 'sachidananda.23cs124@sode-edu.in' },
      { id: 101, email: 'ravikumar.23cs118@sode-edu.in' },
      { id: 102, email: 'mohammed.23cs074@sode-edu.in' }, // Waqas
      { id: 103, email: 'sairaj.23cs129@sode-edu.in' },
      { id: 104, email: 'manoj.23cs066@sode-edu.in' },
      { id: 105, email: 'manish.23cs065@sode-edu.in' }, // Mainshand
    ];

    for (const { id, email } of updates) {
      const res = await User.updateOne(
        { id },
        { $set: { email } },
      );
      console.log(`ID ${id}: matched ${res.matchedCount}, modified ${res.modifiedCount} -> ${email}`);
    }
  } catch (err) {
    console.error('Error updating student emails:', err);
  } finally {
    await mongoose.connection.close();
    console.log('MongoDB connection closed');
  }
}

run();
