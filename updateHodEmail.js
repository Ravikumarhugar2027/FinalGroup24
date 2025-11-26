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

async function updateHodEmail() {
  try {
    await mongoose.connect(MONGODB_URI);
    console.log('Connected to MongoDB');

    // Find the HOD user by ID 10 (Ms. Sahana)
    const hodId = 10;
    const currentHodEmail = 'hod.cs@sode-edu.in';
    const newHodEmail = 'sachidananda154@gmail.com';
    
    // First try to find by ID
    let hod = await User.findOne({ id: hodId });
    
    // If not found by ID, try by current email
    if (!hod) {
      hod = await User.findOne({ email: currentHodEmail });
    }

    if (hod) {
      console.log(`Current HOD details:`);
      console.log(`- Name: ${hod.name}`);
      console.log(`- Current Email: ${hod.email}`);
      console.log(`- Role: ${hod.role}`);
      
      // Update the email
      const result = await User.updateOne(
        { _id: hod._id },
        { $set: { email: newHodEmail } }
      );
      
      if (result.modifiedCount === 1) {
        console.log(`\nSuccessfully updated HOD email to: ${newHodEmail}`);
      } else {
        console.log('No changes were made. The email might already be up to date.');
      }
    } else {
      console.log('HOD user not found in the database. Please check your user records.');
      
      // List all users to help identify the HOD
      console.log('\nListing all users:');
      const allUsers = await User.find({}, 'name email role');
      console.table(allUsers.map(u => ({
        Name: u.name,
        Email: u.email,
        Role: u.role
      })));
    }
  } catch (error) {
    console.error('Error updating HOD email:', error);
  } finally {
    await mongoose.connection.close();
    console.log('\nMongoDB connection closed');
  }
}

updateHodEmail();
