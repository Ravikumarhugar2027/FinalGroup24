import mongoose from 'mongoose';

// Connect to MongoDB
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/timetable-management';

// Define the User schema
const UserSchema = new mongoose.Schema({
  id: { type: Number, required: true, unique: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  name: { type: String, required: true },
  role: { type: String, required: true },
  teacherId: { type: Number },
  className: { type: String }
});

const User = mongoose.model('User', UserSchema);

async function updateTeacherEmail() {
  try {
    await mongoose.connect(MONGODB_URI);
    console.log('Connected to MongoDB');

    // Update Preethi M's email
    const result = await User.updateOne(
      { name: 'Ms. Preethi M' },
      { $set: { email: 'sachidananda812@gmail.com' } }
    );

    if (result.matchedCount === 0) {
      console.log('No teacher found with name "Ms. Preethi M"');
    } else if (result.modifiedCount === 1) {
      console.log('Successfully updated email to sachidananda812@gmail.com');
    } else {
      console.log('Email was already up to date');
    }
  } catch (error) {
    console.error('Error updating teacher email:', error);
  } finally {
    await mongoose.connection.close();
    console.log('MongoDB connection closed');
  }
}

updateTeacherEmail();
