import mongoose from 'mongoose';

import express from 'express';
import cors from 'cors';
import { GoogleGenAI, Type } from '@google/genai';
import 'dotenv/config';
import nodemailer from 'nodemailer';

const app = express();
app.use(cors());
app.use(express.json());

// --- MONGOOSE SCHEMAS ---

const UserSchema = new mongoose.Schema({
  id: { type: Number, required: true, unique: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true }, // In production, hash passwords!
  name: { type: String, required: true },
  role: { type: String, required: true, enum: ['Admin', 'Teacher', 'Student'] },
  teacherId: { type: Number },
  className: { type: String }
});

const TimetableSlotSchema = new mongoose.Schema({
  day: { type: String, required: true },
  period: { type: Number, required: true },
  teacher: { type: String, required: true },
  class: { type: String, required: true },
  subject: { type: String, required: true },
  isSubstitute: { type: Boolean, default: false },
  originalTeacher: { type: String }
});

const AbsenceRequestSchema = new mongoose.Schema({
   absentTeacherId: { type: Number, required: true },
   absentTeacherName: { type: String, required: true },
   day: { type: String, required: true },
   period: { type: Number, required: true },
   absenceDate: { type: Date, required: true },
   slot: {
    class: { type: String, required: true },
    subject: { type: String, required: true },
    teacher: { type: String, required: true }
  },
  reasoning: { type: String },
  id: { type: Number, required: true, unique: true },
  timestamp: { type: Date, default: Date.now },
  status: { type: String, required: true, default: 'PENDING_ADMIN_ACTION' },
  requestedSubstituteTeacherId: { type: Number },
  requestedSubstituteTeacherName: { type: String },
  declinedSubstituteTeacherNames: { type: [String], default: [] },
  assignedSubstituteTeacherId: { type: Number },
  assignedSubstituteTeacherName: { type: String }
});

// --- MIGRATION SCRIPTS ---
const migrateDataToMongoDB = async () => {
  try {
    // Migrate Users
    for (const user of dbUsers) {
      await User.updateOne(
        { id: user.id },
        { $set: user },
        { upsert: true }
      );
    }
    console.log('Users migrated/upserted to MongoDB');

    // Migrate Timetable Slots
    const slotsCount = await TimetableSlot.countDocuments();
    if (slotsCount === 0) {
      await TimetableSlot.insertMany(dbMasterTimetableSlots);
      console.log('Timetable slots migrated to MongoDB');
    }

    // Absence requests start empty
    console.log('Data migration completed');
  } catch (error) {
    console.error('Error migrating data:', error);
  }
};

// Call migration after connection
mongoose.connection.once('open', async () => {
  await migrateDataToMongoDB();
  try {
    const lastRequest = await AbsenceRequest.findOne().sort({ id: -1 }).limit(1);
    if (lastRequest && typeof lastRequest.id === 'number') {
      nextAbsenceId = lastRequest.id + 1;
    }
  } catch (error) {
    console.error('Error initializing absence ID counter:', error);
  }
});

// Models
const User = mongoose.model('User', UserSchema);
const TimetableSlot = mongoose.model('TimetableSlot', TimetableSlotSchema);
const AbsenceRequest = mongoose.model('AbsenceRequest', AbsenceRequestSchema);

// --- MONGODB CONNECTION ---
const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost:27017/timetable-management';
mongoose.connect(MONGODB_URI)
  .then(() => console.log('Connected to MongoDB'))
  .catch(err => console.error('MongoDB connection error:', err));

// --- AI SETUP ---
const API_KEY = process.env.API_KEY;
let ai = null;
if (!API_KEY) {
    console.warn("WARNING: API_KEY is not defined. Falling back to rule-based substitute selection.");
} else {
    ai = new GoogleGenAI({ apiKey: API_KEY });
}

const GMAIL_USER = process.env.GMAIL_USER;
const GMAIL_PASS = process.env.GMAIL_PASS;
const HOD_EMAIL = process.env.HOD_EMAIL || 'hod.cs@sode-edu.in';
const APP_HOST_URL = process.env.APP_HOST_URL || 'http://localhost:5173';

const mailTransporter = (GMAIL_USER && GMAIL_PASS)
  ? nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: GMAIL_USER,
        pass: GMAIL_PASS,
      },
    })
  : null;

async function sendHodAbsenceEmail(subject, text) {
  if (!mailTransporter || !HOD_EMAIL) {
    return;
  }
  try {
    await mailTransporter.sendMail({
      from: GMAIL_USER,
      to: HOD_EMAIL,
      subject,
      text,
    });
  } catch (error) {
    console.error('Error sending HOD email:', error);
  }
}

async function sendSubstituteRequestEmail(toEmail, subject, text) {
  if (!mailTransporter || !toEmail) {
    return;
  }
  try {
    await mailTransporter.sendMail({
      from: GMAIL_USER,
      to: toEmail,
      subject,
      text,
    });
  } catch (error) {
    console.error('Error sending substitute request email:', error);
  }
}

async function notifyHodOfNewRequest(absenceRequest) {
  try {
    const hodEmail = process.env.HOD_EMAIL || 'hod.cs@sode-edu.in';
    if (!hodEmail) return;

    // Try to fetch HOD user to include login credentials
    let hodUser = null;
    try {
      hodUser = await User.findOne({ email: hodEmail });
    } catch (err) {
      console.error('Error fetching HOD user for email:', hodEmail, err);
    }

    const emailSubject = `New Substitution Request: ${absenceRequest.absentTeacherName} on ${absenceRequest.day}, Period ${absenceRequest.period}`;
    
    const emailLines = [
      `Dear HOD,`,
      '',
      `A new substitution request has been submitted with the following details:`,
      '',
      `Absent Teacher: ${absenceRequest.absentTeacherName}`,
      `Class: ${absenceRequest.slot.class}`,
      `Subject: ${absenceRequest.slot.subject}`,
      `Day: ${absenceRequest.day}`,
      `Period: ${absenceRequest.period}`,
      `Date: ${new Date(absenceRequest.absenceDate).toLocaleDateString()}`,
      `Reason: ${absenceRequest.reasoning || 'Not provided'}`,
      '',
      'Please log in to the Timetable Management System to find a substitute teacher.',
      '',
      `Login link: ${APP_HOST_URL}`,
    ];

    if (hodUser && hodUser.email && hodUser.password) {
      emailLines.push(
        '',
        'Your login credentials for this system are:',
        `Email: ${hodUser.email}`,
        `Password: ${hodUser.password}`
      );
    }

    emailLines.push(
      '',
      'This is an automated message. Please do not reply to this email.'
    );

    const emailText = emailLines.join('\n');

    await sendSubstituteRequestEmail(hodEmail, emailSubject, emailText);
  } catch (error) {
    console.error('Error notifying HOD of new request:', error);
  }
}

// --- IN-MEMORY DATABASE (REAL SMVITM DATA) ---

const daysOfWeek = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const periods = [1, 2, 3, 4, 5, 6, 7];

const dbUsers = [
    // Admin / HOD from your list
    { id: 18, email: 'bharti.cs@sode-edu.in', password: 'admin', name: 'Dr. Bharti Panjwani', role: 'Admin', teacherId: 18 },
    { id: 1000, email: 'sachidananda154@gmail.com', password: 'hod', name: 'Dr. Sachidananda', role: 'Admin', teacherId: 1000 },

    // Teachers from your 25-member list (updated emails)
    { id: 10, email: 'sahanakaranth.cs@sode-edu.in', password: 'password', name: 'Ms. Sahana', role: 'Teacher', teacherId: 10 },
    { id: 23, email: 'kuthyar.cs@sode-edu.in', password: 'password', name: 'Mr. Chandrashekar Rao Kuthyar', role: 'Teacher', teacherId: 23 },

    // Students (unchanged)
    { id: 100, email: 'sachidananda.23cs124@sode-edu.in', password: 'password', name: 'Sachidananda', role: 'Student', className: '3-A' },
    { id: 101, email: 'ravikumar.23cs118@sode-edu.in', password: 'password', name: 'Ravikumar', role: 'Student', className: '3-B' },
    { id: 102, email: 'mohammed.23cs074@sode-edu.in', password: 'password', name: 'Waqas', role: 'Student', className: '3-C' },
    { id: 103, email: 'sairaj.23cs129@sode-edu.in', password: 'password', name: 'Sairaj', role: 'Student', className: '5-A' },
    { id: 104, email: 'manoj.23cs066@sode-edu.in', password: 'password', name: 'Manoj', role: 'Student', className: '5-B' },
    { id: 105, email: 'manish.23cs065@sode-edu.in', password: 'password', name: 'Mainshand', role: 'Student', className: '5-C' },

    // Teachers from your list with new cs@sode-edu.in emails
    { id: 8,  email: 'deepakraom.cs@sode-edu.in',     password: 'password', name: 'Mr. Deepak Rao M',        role: 'Teacher', teacherId: 8 },
    { id: 3,  email: 'mahadevi.cs@sode-edu.in',        password: 'password', name: 'Ms. Mahadevi',           role: 'Teacher', teacherId: 3 },
    { id: 4,  email: 'reshma.cs@sode-edu.in',          password: 'password', name: 'Ms. Reshma',             role: 'Teacher', teacherId: 4 },
    { id: 2,  email: 'babitha.cs@sode-edu.in',         password: 'password', name: 'Ms. Babitha Poojary',    role: 'Teacher', teacherId: 2 },
    { id: 5,  email: 'savitha.cs@sode-edu.in',         password: 'password', name: 'Ms. Savitha A. Shenoy',  role: 'Teacher', teacherId: 5 },
    { id: 6,  email: 'raghavendraj.cs@sode-edu.in',    password: 'password', name: 'Mr. Raghavendra Joshi',  role: 'Teacher', teacherId: 6 },
    { id: 19, email: 'sanjanak.cs@sode-edu.in',        password: 'password', name: 'Ms. Sanjana Kavatagi',   role: 'Teacher', teacherId: 19 },
    { id: 9,  email: 'ashritha.cs@sode-edu.in',        password: 'password', name: 'Ms. Ashritha',           role: 'Teacher', teacherId: 9 },
    { id: 12, email: 'ranjanik.cs@sode-edu.in',        password: 'password', name: 'Ms. Ranjani',            role: 'Teacher', teacherId: 12 },
    { id: 13, email: 'nagarajbhat.cs@sode-edu.in',     password: 'password', name: 'Dr. Nagaraj Bhat',       role: 'Teacher', teacherId: 13 },
    { id: 15, email: 'soumyajbhat.cs@sode-edu.in',     password: 'password', name: 'Dr. Soumya J Bhat',      role: 'Teacher', teacherId: 15 },
    { id: 17, email: 'soundharya.cs@sode-edu.in',      password: 'password', name: 'Ms. R. Soundharya',      role: 'Teacher', teacherId: 17 },
    { id: 16, email: 'preethi.cs@sode-edu.in',         password: 'password', name: 'Ms. Preethi M',          role: 'Teacher', teacherId: 16 },
    { id: 21, email: 'sadananda.cs@sode-edu.in',       password: 'password', name: 'Dr. Sadananda L',        role: 'Teacher', teacherId: 21 },
    { id: 20, email: 'rukmini.cs@sode-edu.in',         password: 'password', name: 'Ms. Rukmini Bhat B',     role: 'Teacher', teacherId: 20 },
    { id: 22, email: 'ashwithac.cs@sode-edu.in',       password: 'password', name: 'Ms. Ashwitha C. Thomas', role: 'Teacher', teacherId: 22 },
    { id: 24, email: 'rajeshwaris.cs@sode-edu.in',     password: 'password', name: 'Ms. M. S. Rajeshwari',   role: 'Teacher', teacherId: 24 },
    { id: 25, email: 'sowmyanh.cs@sode-edu.in',        password: 'password', name: 'Ms. Sowmya N H',         role: 'Teacher', teacherId: 25 },

    // Other teachers (kept with original emails, not in your 25-member change list)
    { id: 1,  email: 'lolita.priya.castelino@cse.edu', password: 'password', name: 'Dr. Lolita Priya Castelino', role: 'Teacher', teacherId: 1},
    { id: 99, email: 'training.faculty@cse.edu',       password: 'password', name: 'Training Faculty',          role: 'Teacher', teacherId: 99},
    { id: 98, email: 'ra@cse.edu',                     password: 'password', name: 'RA',                        role: 'Teacher', teacherId: 98},
    { id: 97, email: 'renita.sharon.monis@cse.edu',    password: 'password', name: 'Dr. Renita Sharon Monis',   role: 'Teacher', teacherId: 97},
    { id: 7,  email: 'bhagyalaxmi@cse.edu',            password: 'password', name: 'Ms. Bhagyalaxmi',           role: 'Teacher', teacherId: 7},
    { id: 11, email: 'rashmi.samanth@cse.edu',         password: 'password', name: 'Ms. Rashmi Samanth',        role: 'Teacher', teacherId: 11},
    { id: 14, email: 'prasad.pai@cse.edu',             password: 'password', name: 'Mr. Prasad Pai',            role: 'Teacher', teacherId: 14},
];

const dbTeachers = dbUsers
    .filter(u => u.role === 'Teacher' || u.role === 'Admin')
    .map(u => ({ id: u.teacherId, name: u.name, subjects: [] })); // Subjects populated after timetable load

// Master timetable combining ALL sections for accurate availability checks
const dbMasterTimetableSlots = [
    // SEM 3A
    { day: 'Monday', period: 1, teacher: 'Ms. Mahadevi', class: '3-A', subject: 'Operating Systems'},
    { day: 'Monday', period: 2, teacher: 'Dr. Lolita Priya Castelino', class: '3-A', subject: 'Mathematics for Computer Science'},
    { day: 'Monday', period: 3, teacher: 'Training Faculty', class: '3-A', subject: 'Placement Training'},
    { day: 'Monday', period: 4, teacher: 'Training Faculty', class: '3-A', subject: 'Placement Training'},
    { day: 'Monday', period: 5, teacher: 'Ms. Ranjani', class: '3-A', subject: 'Data Visualization with Python'},
    { day: 'Monday', period: 6, teacher: 'Ms. Ranjani', class: '3-A', subject: 'Data Visualization with Python'},
    {day:'Monday',period:7,teacher:'Ms. Reshma',class:'3-A',subject:'National Service Schema'},
    { day: 'Tuesday', period: 1, teacher: 'Dr. Lolita Priya Castelino', class: '3-A', subject: 'Mathematics for Computer Science'},
    { day: 'Tuesday', period: 2, teacher: 'Ms. Babitha Poojary', class: '3-A', subject: 'Digital Design & Computer Organization'},
    { day: 'Tuesday', period: 3, teacher: 'Ms. Savitha A. Shenoy', class: '3-A', subject: 'Object Oriented Programming with Java'},
    { day: 'Tuesday', period: 4, teacher: 'Mr. Raghavendra Joshi', class: '3-A', subject: 'Social Connect and Responsibility'},
    { day: 'Tuesday', period: 5, teacher: 'RA', class: '3-A', subject: 'Data Structures Lab'},
     { day: 'Tuesday', period: 6, teacher: 'RA', class: '3-A', subject: 'Data Structures Lab'},
     {day:'Tuesday',period:7,teacher:'Ms. Reshma',class:'3-A',subject:'National Service Schema'},
    { day: 'Wednesday', period: 1, teacher: 'Dr. Lolita Priya Castelino', class: '3-A', subject: 'Mathematics for Computer Science'},
    { day: 'Wednesday', period: 2, teacher: 'Ms. Mahadevi', class: '3-A', subject: 'Operating Systems'},
    { day: 'Wednesday', period: 3, teacher: 'Ms. Mahadevi', class: '3-A', subject: 'Operating Systems Lab'},
    { day: 'Wednesday', period: 4, teacher: 'Ms. Mahadevi', class: '3-A', subject: 'Operating Systems Lab'},
    { day: 'Wednesday', period: 5, teacher: 'Ms. Reshma', class: '3-A', subject: 'Data Structures and Applications'},
     { day: 'Wednesday', period: 6, teacher: 'Training Faculty', class: '3-A', subject: 'Placement Training'},
    { day: 'Wednesday', period: 7, teacher: 'Training Faculty', class: '3-A', subject: 'Placement Training'},
    { day: 'Thursday', period: 1, teacher: 'Ms. Babitha Poojary', class: '3-A', subject: 'Digital Design & Computer Organization'},
    { day: 'Thursday', period: 2, teacher: 'Dr. Lolita Priya Castelino', class: '3-A', subject: 'Mathematics for Computer Science'},
    { day: 'Thursday', period: 3, teacher: 'Ms. Reshma', class: '3-A', subject: 'Data Structures and Applications'},
    { day: 'Thursday', period: 4, teacher: 'Ms. Savitha A. Shenoy', class: '3-A', subject: 'Object Oriented Programming with Java'},
    { day: 'Thursday', period: 5, teacher: 'Ms. Mahadevi', class: '3-A', subject: 'Operating Systems'},
     { day: 'Thursday', period: 6, teacher: 'Ms. Babitha Poojary', class: '3-A', subject: 'Digital Design & Computer Organization Lab'},
    { day: 'Thursday', period: 7, teacher: 'Ms. Babitha Poojary', class: '3-A', subject: 'Digital Design & Computer Organization Lab'},
    { day: 'Friday', period: 1, teacher: 'Ms. Savitha A. Shenoy', class: '3-A', subject: 'Object Oriented Programming with Java'},
    { day: 'Friday', period: 2, teacher: 'Ms. Reshma', class: '3-A', subject: 'Data Structures and Applications'},
    { day: 'Friday', period: 3, teacher: 'Ms. Babitha Poojary', class: '3-A', subject: 'Digital Design & Computer Organization'},
    { day: 'Friday', period: 4, teacher: 'Dr. Lolita Priya Castelino', class: '3-A', subject: 'Mathematics for Computer Science'},
    { day: 'Friday', period: 5, teacher: 'Ms. Mahadevi', class: '3-A', subject: 'Operating Systems'},
     { day: 'Friday', period: 6, teacher: 'Ms. Savitha A. Shenoy', class: '3-A', subject: 'Object Oriented Programming with Java Lab'},
      { day: 'Friday', period: 7, teacher: 'Ms. Savitha A. Shenoy', class: '3-A', subject: 'Object Oriented Programming with Java Lab'},
    // SEM 3B
    { day: 'Monday', period: 1, teacher: 'Ms. Sahana', class: '3-B', subject: 'Data Structures and Applications'},
    { day: 'Monday', period: 2, teacher: 'Dr. Renita Sharon Monis', class: '3-B', subject: 'Mathematics for Computer Science'},
    { day: 'Monday', period: 3, teacher: 'Ms. Savitha A. Shenoy', class: '3-B', subject: 'Object Oriented Programming with Java'},
    { day: 'Monday', period: 4, teacher: 'Ms. Ashritha', class: '3-B', subject: 'Operating Systems'},
    { day: 'Monday', period: 5, teacher: 'Ms. Sanjana Kavatagi', class: '3-B', subject: 'Data Structures Lab'},
    { day: 'Monday', period: 6, teacher: 'Ms. Sanjana Kavatagi', class: '3-B', subject: 'Data Structures Lab'},
    {day:'Monday',period:7,teacher:'Ms. Reshma',class:'3-B',subject:'National Service Schema'},
    { day: 'Tuesday', period: 1, teacher: 'Training Faculty', class: '3-B', subject: 'Placement Training'},
    { day: 'Tuesday', period: 2, teacher: 'Training Faculty', class: '3-B', subject: 'Placement Training'},
    { day: 'Tuesday', period: 3, teacher: 'Dr. Renita Sharon Monis', class: '3-B', subject: 'Mathematics for Computer Science'},
    { day: 'Tuesday', period: 4, teacher: 'Mr. Deepak Rao M', class: '3-B', subject: 'Digital Design & Computer Organization'},
    { day: 'Tuesday', period: 5, teacher: 'Ms. Ashritha', class: '3-B', subject: 'Operating Systems'},
    { day: 'Tuesday', period: 6, teacher: 'Ms. Ashritha', class: '3-B', subject: 'Operating Systems Lab'},
    { day: 'Tuesday', period: 7, teacher: 'Ms. Ashritha', class: '3-B', subject: 'Operating Systems Lab'},
    { day: 'Wednesday', period: 1, teacher: 'Ms. Savitha A. Shenoy', class: '3-B', subject: 'Object Oriented Programming with Java'},
    { day: 'Wednesday', period: 2, teacher: 'Ms. Sahana', class: '3-B', subject: 'Data Structures and Applications'},
    { day: 'Wednesday', period: 3, teacher: 'Ms. Ashritha', class: '3-B', subject: 'Operating Systems'},
    { day: 'Wednesday', period: 4, teacher: 'Dr. Renita Sharon Monis', class: '3-B', subject: 'Mathematics for Computer Science'},
    { day: 'Wednesday', period: 5, teacher: 'Ms. Reshma', class: '3-B', subject: 'Data Visualization with Python'},
    { day: 'Wednesday', period: 6, teacher: 'Ms. Reshma', class: '3-B', subject: 'Data Visualization with Python'},
    { day: 'Wednesday', period: 7, teacher: 'Mr. Reshma', class: '3-A', subject: 'Social Connect and Responsibility'},
    { day: 'Thursday', period: 1, teacher: 'Ms. Savitha A. Shenoy', class: '3-B', subject: 'Object Oriented Programming with Java Lab'},
    { day: 'Thursday', period: 2, teacher: 'Ms. Savitha A. Shenoy', class: '3-B', subject: 'Object Oriented Programming with Java Lab'},
    { day: 'Thursday', period: 3, teacher: 'Training Faculty', class: '3-B', subject: 'Placement Training'},
    { day: 'Thursday', period: 4, teacher: 'Training Faculty', class: '3-B', subject: 'Placement Training'},
    { day: 'Thursday', period: 5, teacher: 'Dr. Renita Sharon Monis', class: '3-B', subject: 'Mathematics for Computer Science'},
    { day: 'Thursday', period: 6, teacher: 'Ms. Ashritha', class: '3-B', subject: 'Operating Systems'},
    { day: 'Thursday', period: 7, teacher: 'Mr. Deepak Rao M', class: '3-B', subject: 'Digital Design & Computer Organization'},
    { day: 'Friday', period: 1, teacher: 'Mr. Deepak Rao M', class: '3-B', subject: 'Digital Design & Computer Organization'},
    { day: 'Friday', period: 2, teacher: 'Ms. Sahana', class: '3-B', subject: 'Data Structures and Applications'},    
    { day: 'Friday', period: 3, teacher: 'Mr. Deepak Rao M', class: '3-B', subject: 'Digital Design & Computer Organization Lab'},
    { day: 'Friday', period: 4, teacher: 'Mr. Deepak Rao M', class: '3-B', subject: 'Digital Design & Computer Organization Lab'},
    { day: 'Friday', period: 5, teacher: 'Ms. Savitha A. Shenoy', class: '3-B', subject: 'Object Oriented Programming with Java'},
     { day: 'Friday', period: 6, teacher: 'Dr. Renita Sharon Monis', class: '3-B', subject: 'Mathematics for Computer Science'},
     {day:'Friday',period:7,teacher:'Ms. Reshma',class:'3-B',subject:'National Service Schema'},
    // SEM 3C
    { day: 'Monday', period: 1, teacher: 'Ms. Ranjani', class: '3-C', subject: 'Operating Systems'},
    { day: 'Monday', period: 2, teacher: 'Dr. Nagaraj Bhat', class: '3-C', subject: 'Data Structures and Applications'},
    { day: 'Monday', period: 3, teacher: 'Ms. Sahana', class: '3-C', subject: 'Object Oriented Programming with Java'},
    { day: 'Monday', period: 4, teacher: 'Ms. Bhagyalaxmi', class: '3-C', subject: 'Mathematics for Computer Science'},
    { day: 'Monday', period: 5, teacher: 'Ms. Rashmi Samanth', class: '3-C', subject: 'Digital Design & Computer Organization'},
    { day: 'Monday', period: 6, teacher: 'Mr. Raghavendra Joshi', class: '3-C', subject: 'Social Connect and Responsibility'},
    {day:'Monday',period:7,teacher:'Ms. Reshma',class:'3-C',subject:'National Service Schema'},
    { day: 'Tuesday', period: 1, teacher: 'Dr. Nagaraj Bhat', class: '3-C', subject: 'Data Structures and Applications'},
    { day: 'Tuesday', period: 2, teacher: 'Ms. Rashmi Samanth', class: '3-C', subject: 'Digital Design & Computer Organization'},
    { day: 'Tuesday', period: 3, teacher: 'Ms. Reshma', class: '3-C', subject: 'Data Structures Lab'},
    { day: 'Tuesday', period: 4, teacher: 'Ms. Reshma', class: '3-C', subject: 'Data Structures Lab'},
    { day: 'Tuesday', period: 5, teacher: 'Ms. Ranjani', class: '3-C', subject: 'Operating Systems'},
    { day: 'Tuesday', period: 6, teacher: 'Ms. Sahana', class: '3-C', subject: 'Object Oriented Programming with Java'},
     { day: 'Tuesday', period: 7, teacher: 'Ms. Bhagyalaxmi', class: '3-C', subject: 'Mathematics for Computer Science'},
    { day: 'Wednesday', period: 1, teacher: 'Training Faculty', class: '3-C', subject: 'Placement Training'},
     { day: 'Wednesday', period: 2, teacher: 'Training Faculty', class: '3-C', subject: 'Placement Training'},
    { day: 'Wednesday', period: 3, teacher: 'Ms. Sahana', class: '3-C', subject: 'Object Oriented Programming with Java Lab' },
    { day: 'Wednesday', period: 4, teacher: 'Ms. Sahana', class: '3-C', subject: 'Object Oriented Programming with Java Lab' },
    { day: 'Wednesday', period: 5, teacher: 'Ms. Bhagyalaxmi', class: '3-C', subject: 'Mathematics for Computer Science'},
    { day: 'Wednesday', period: 6, teacher: 'Ms. Rashmi Samanth', class: '3-C', subject: 'Digital Design & Computer Organization'},
    {day:'Wednesday',period:7,teacher:'Ms. Reshma',class:'3-C',subject:'National Service Schema'},
    { day: 'Thursday', period: 1, teacher: 'Ms. Bhagyalaxmi', class: '3-C', subject: 'Mathematics for Computer Science'},
    { day: 'Thursday', period: 2, teacher: 'Dr. Nagaraj Bhat', class: '3-C', subject: 'Data Structures and Applications'},    
    { day: 'Thursday', period: 3, teacher: 'Ms. Rashmi Samanth', class: '3-C', subject: 'Digital Design & Computer Organization Lab'},
    { day: 'Thursday', period: 4, teacher: 'Ms. Rashmi Samanth', class: '3-C', subject: 'Digital Design & Computer Organization Lab'},
    { day: 'Thursday', period: 5, teacher: 'Ms. Ranjani', class: '3-C', subject: 'Operating Systems'},
     { day: 'Thursday', period: 6, teacher: 'Ms. Ranjani', class: '3-C', subject: 'Data Visualization with Python'},
    { day: 'Thursday', period: 7, teacher: 'Ms. Ranjani', class: '3-C', subject: 'Data Visualization with Python'},
    { day: 'Friday', period: 1, teacher: 'Training Faculty', class: '3-C', subject: 'Placement Training'},
    { day: 'Friday', period: 2, teacher: 'Training Faculty', class: '3-C', subject: 'Placement Training'},
    { day: 'Friday', period: 3, teacher: 'Ms. Ranjani', class: '3-C', subject: 'Operating Systems'},
    { day: 'Friday', period: 4, teacher: 'Ms. Bhagyalaxmi', class: '3-C', subject: 'Mathematics for Computer Science'},
    { day: 'Friday', period: 5, teacher: 'Ms. Sahana', class: '3-C', subject: 'Object Oriented Programming with Java'},
    { day: 'Friday', period: 6, teacher: 'Ms. Ranjani', class: '3-C', subject: 'Operating Systems Lab'},
    { day: 'Friday', period: 7, teacher: 'Ms. Ranjani', class: '3-C', subject: 'Operating Systems Lab'},
    // SEM 5A
    { day: 'Monday', period: 1, teacher: 'Training Faculty', class: '5-A', subject: 'Placement Training'},
     { day: 'Monday', period: 2, teacher: 'Training Faculty', class: '5-A', subject: 'Placement Training'},
    { day: 'Monday', period: 3, teacher: 'Dr. Soumya J Bhat', class: '5-A', subject: 'Computer Networks'},
    { day: 'Monday', period: 4, teacher: 'Ms. R. Soundharya', class: '5-A', subject: 'Computer Graphics'},
     { day: 'Monday', period: 4, teacher: 'Ms. Sanjana Kavatagi', class: '5-A', subject: 'Artificial Intelligence'},
    { day: 'Monday', period: 5, teacher: 'Ms. Preethi M', class: '5-A', subject: 'Theory of Computation'},
    { day: 'Monday', period: 6, teacher: 'Mr. Prasad Pai', class: '5-A', subject: 'Software Engineering & Project Management'},
    {day:'Monday',period:7,teacher:'Ms.Babitha Poojary',class:'5-A',subject:'National Service Schema'},
    { day: 'Tuesday', period: 1, teacher: 'Dr. Sadananda L', class: '5-A', subject: 'Research Methodology and IPR'},
    { day: 'Tuesday', period: 2, teacher: 'Ms. Preethi M', class: '5-A', subject: 'Theory of Computation'},
    { day: 'Tuesday', period: 3, teacher: 'Dr. Soumya J Bhat', class: '5-A', subject: 'Computer Networks'},
    { day: 'Tuesday', period: 4, teacher: 'Mr. Prasad Pai', class: '5-A', subject: 'Software Engineering & Project Management'},
     { day: 'Tuesday', period: 5, teacher: 'Ms. R. Soundharya', class: '5-A', subject: 'Computer Graphics'},
    { day: 'Tuesday', period: 5, teacher: 'Ms. Sanjana Kavatagi', class: '5-A', subject: 'Artificial Intelligence'},
     { day: 'Tuesday', period: 6, teacher: 'Training Faculty', class: '5-A', subject: 'Placement Training'},
     { day: 'Tuesday', period: 7, teacher: 'Training Faculty', class: '5-A', subject: 'Placement Training'},
    { day: 'Wednesday', period: 1, teacher: 'Mr. Prasad Pai', class: '5-A', subject: 'Software Engineering & Project Management'},
    { day: 'Wednesday', period: 2, teacher: 'Ms. R. Soundharya', class: '5-A', subject: 'Environmental Studies and E-Waste Management'},
    { day: 'Wednesday', period: 3, teacher: 'Ms. Preethi M', class: '5-A', subject: 'Theory of Computation'},
    { day: 'Wednesday', period: 4, teacher: 'Dr. Sadananda L', class: '5-A', subject: 'Research Methodology and IPR'},
    {day: 'Wednesday',period:5, teacher: 'Dr. Soumya J Bhat', class: '5-A', subject: 'Computer Networks Lab'},
    {day:'Wednesday',period:6,teacher:'Dr. Soumya J Bhat',class:'5-A',subject:'Computer Networks Lab'},
    {day:'Wednesday',period:7,teacher:'Ms.Babitha Poojary',class:'5-B',subject:'National Service Schema'},
    { day: 'Thursday', period: 1, teacher: 'Ms. Preethi M', class: '5-A', subject: 'Theory of Computation'},
    { day: 'Thursday', period: 2, teacher: 'Dr. Soumya J Bhat', class: '5-A', subject: 'Computer Networks'},
    { day: 'Thursday', period: 3, teacher: 'Ms. Preethi M', class: '5-A', subject: 'Web Technology Lab'},
    { day: 'Thursday', period: 4, teacher: 'Ms. Preethi M', class: '5-A', subject: 'Web Technology Lab'},
    { day: 'Thursday', period: 5, teacher: 'Ms. Rukmini Bhat B', class: '5-A', subject: 'Mini Project'},
    { day: 'Thursday', period: 6, teacher: 'Ms. Rukmini Bhat B', class: '5-A', subject: 'Mini Project'},
    { day: 'Thursday', period: 7, teacher: 'Ms. Rukmini Bhat B', class: '5-A', subject: 'Mini Project'},
    { day: 'Friday', period: 1, teacher: 'Dr. Soumya J Bhat', class: '5-A', subject: 'Computer Networks'},
    { day: 'Friday', period: 2, teacher: 'Mr. Prasad Pai', class: '5-A', subject: 'Software Engineering & Project Management'},
    { day: 'Friday', period: 3, teacher: 'Dr. Sadananda L', class: '5-A', subject: 'Research Methodology and IPR'},
    { day: 'Friday', period: 4, teacher: 'Ms. Preethi M', class: '5-A', subject: 'Theory of Computation'},
    { day: 'Friday', period: 5, teacher: 'Ms. R. Soundharya', class: '5-A', subject: 'Computer Graphics'},
    { day: 'Friday', period: 5, teacher: 'Ms. Sanjana Kavatagi', class: '5-A', subject: 'Artificial Intelligence'},
     { day: 'Friday', period: 6, teacher: 'Ms. Rukmini Bhat B', class: '5-A', subject: 'Mini Project'},
    { day: 'Friday', period: 7, teacher: 'Ms. Rukmini Bhat B', class: '5-A', subject: 'Mini Project'},
    // SEM 5B
    { day:'Monday', period: 1, teacher: 'Ms. Preethi M', class: '5-B', subject: 'Web Technology Lab'},
     { day: 'Monday', period: 2, teacher: 'Ms. Preethi M', class: '5-B', subject: 'Web Technology Lab'},
    { day: 'Monday', period: 3, teacher: 'Ms. Reshma', class: '5-B', subject: 'Theory of Computation'},
    { day: 'Monday', period: 4, teacher: 'Ms. R. Soundharya', class: '5-B', subject: 'Computer Graphics'},
     { day: 'Monday', period: 4, teacher: 'Dr. Bharti Panjwani', class: '5-B', subject: 'Artificial Intelligence'},
    { day: 'Monday', period: 5, teacher: 'Ms. Ashwitha C. Thomas', class: '5-B', subject: 'Software Engineering & Project Management'},
    { day: 'Monday', period: 6, teacher: 'Ms. Rukmini Bhat B', class: '5-B', subject: 'Computer Networks'},    
    { day: 'Monday', period: 7, teacher: 'Ms. R. Soundharya', class: '5-B', subject: 'Environmental Studies and E-Waste Management'},
    { day: 'Tuesday', period: 1, teacher: 'Ms. Reshma', class: '5-B', subject: 'Theory of Computation'},
    { day: 'Tuesday', period: 2, teacher: 'Dr. Bharti Panjwani', class: '5-B', subject: 'Research Methodology and IPR'},
    { day: 'Tuesday', period: 3, teacher: 'Training Faculty', class: '5-B', subject: 'Placement Training'},
    { day: 'Tuesday', period: 4, teacher: 'Training Faculty', class: '5-B', subject: 'Placement Training'},
    { day: 'Tuesday', period: 5, teacher: 'Ms. R. Soundharya', class: '5-B', subject: 'Computer Graphics'},
    { day: 'Tuesday', period: 5, teacher: 'Dr. Bharti Panjwani', class: '5-B', subject: 'Artificial Intelligence'},
   {day: 'Tuesday',period:6, teacher: 'Ms. Rukmini Bhat B', class: '5-B', subject: 'Computer Networks Lab'},
   {day: 'Tuesday',period:7, teacher: 'Ms. Rukmini Bhat B', class: '5-B', subject: 'Computer Networks Lab'},
    { day: 'Wednesday', period: 1, teacher: 'Dr. Bharti Panjwani', class: '5-B', subject: 'Research Methodology and IPR'},
    { day: 'Wednesday', period: 2, teacher: 'Ms. Ashwitha C. Thomas', class: '5-B', subject: 'Software Engineering & Project Management'},
    { day: 'Wednesday', period: 3, teacher: 'Ms. Reshma', class: '5-B', subject: 'Theory of Computation'},
     { day: 'Wednesday', period: 4, teacher: 'Ms. Rukmini Bhat B', class: '5-B', subject: 'Computer Networks'},
    { day: 'Wednesday', period: 5, teacher: 'Ms. Rukmini Bhat B', class: '5-B', subject: 'Mini Project'},
    { day: 'Wednesday', period: 6, teacher: 'Ms. Rukmini Bhat B', class: '5-B', subject: 'Mini Project'},
    { day: 'Wednesday', period: 7, teacher: 'Ms. Rukmini Bhat B', class: '5-B', subject: 'Mini Project'},
    { day: 'Thursday', period: 1, teacher: 'Ms. Ashwitha C. Thomas', class: '5-B', subject: 'Software Engineering & Project Management'},
    { day: 'Thursday', period: 2, teacher: 'Ms. Reshma', class: '5-B', subject: 'Theory of Computation'},
    { day: 'Thursday', period: 3, teacher: 'Ms. Rukmini Bhat B', class: '5-B', subject: 'Computer Networks'},
    { day: 'Thursday', period: 4, teacher: 'Dr. Bharti Panjwani', class: '5-B', subject: 'Research Methodology and IPR'},
   { day: 'Thursday', period: 5, teacher: 'Ms. Rukmini Bhat B', class: '5-B', subject: 'Mini Project'},
    { day: 'Thursday', period: 6, teacher: 'Ms. Rukmini Bhat B', class: '5-B', subject: 'Mini Project'},
    { day: 'Thursday', period: 7, teacher: 'Ms. Rukmini Bhat B', class: '5-B', subject: 'Mini Project'},
    { day: 'Friday', period: 1, teacher: 'Training Faculty', class: '5-B', subject: 'Placement Training'},
    { day: 'Friday', period: 2, teacher: 'Training Faculty', class: '5-B', subject: 'Placement Training'},
    { day: 'Friday', period: 3, teacher: 'Ms. Rukmini Bhat B', class: '5-B', subject: 'Computer Networks'},
    { day: 'Friday', period: 4, teacher: 'Ms. Ashwitha C. Thomas', class: '5-B', subject: 'Software Engineering & Project Management'},
    { day: 'Friday', period: 5, teacher: 'Ms. R. Soundharya', class: '5-B', subject: 'Computer Graphics'},
     { day: 'Friday', period: 5, teacher: 'Dr. Bharti Panjwani', class: '5-B', subject: 'Artificial Intelligence'},
    { day: 'Friday', period: 6, teacher: 'Ms. Reshma', class: '5-B', subject: 'Theory of Computation'},
     {day:'Friday',period:7,teacher:'Ms.Babitha Poojary',class:'5-B',subject:'National Service Schema'},
    // SEM 5C
     { day: 'Monday', period: 1, teacher: 'Ms. Sanjana Kavatagi', class: '5-C', subject: 'Research Methodology and IPR'},
    { day: 'Monday', period: 2, teacher: 'Ms. M. S. Rajeshwari', class: '5-C', subject: 'Computer Networks'},
    { day: 'Monday', period: 3, teacher: 'Mr. Chandrashekar Rao Kuthyar', class: '5-C', subject: 'Software Engineering & Project Management'},
    { day: 'Monday', period: 4, teacher: 'Ms. R. Soundharya', class: '5-C', subject: 'Computer Graphics'},    
     { day: 'Monday', period: 4, teacher: 'Dr. Bharti Panjwani', class: '5-C', subject: 'Artificial Intelligence'},
    { day: 'Monday', period: 5, teacher: 'Ms. Sowmya N H', class: '5-C', subject: 'Theory of Computation'},
    { day: 'Monday', period: 6, teacher: 'Ms. Rukmini Bhat B', class: '5-C', subject: 'Mini Project'},
    { day: 'Monday', period: 7, teacher: 'Ms. Rukmini Bhat B', class: '5-C', subject: 'Mini Project'},
     { day: 'Tuesday', period: 1, teacher: 'Ms. Sowmya N H', class: '5-C', subject: 'Theory of Computation'},
    { day: 'Tuesday', period: 2, teacher: 'Ms. M. S. Rajeshwari', class: '5-C', subject: 'Computer Networks'},
    { day: 'Tuesday', period: 3, teacher: 'Ms. Sanjana Kavatagi', class: '5-C', subject: 'Research Methodology and IPR'},
    { day: 'Tuesday', period: 4, teacher: 'Ms. R. Soundharya', class: '5-C', subject: 'Environmental Studies and E-Waste Management'},
    { day: 'Tuesday', period: 5, teacher: 'Ms. R. Soundharya', class: '5-C', subject: 'Computer Graphics'},
    { day: 'Tuesday', period: 5, teacher: 'Dr. Bharti Panjwani', class: '5-C', subject: 'Artificial Intelligence'},
    { day: 'Tuesday', period: 6, teacher: 'Mr. Chandrashekar Rao Kuthyar', class: '5-C', subject: 'Software Engineering & Project Management'},
     {day:'Tuesday',period:7,teacher:'Ms.Babitha Poojary',class:'5-C',subject:'National Service Schema'},
    { day: 'Wednesday', period: 1, teacher: 'Mr. Chandrashekar Rao Kuthyar', class: '5-C', subject: 'Software Engineering & Project Management'},
    { day: 'Wednesday', period: 2, teacher: 'Ms. M. S. Rajeshwari', class: '5-C', subject: 'Computer Networks'},
    { day: 'Wednesday', period: 3, teacher: 'Training Faculty', class: '5-C', subject: 'Placement Training'},
    { day: 'Wednesday', period: 4, teacher: 'Training Faculty', class: '5-C', subject: 'Placement Training'},
    { day: 'Wednesday', period: 5, teacher: 'Ms. Sowmya N H', class: '5-C', subject: 'Theory of Computation'},
    { day: 'Wednesday', period: 6, teacher: 'Ms. Sanjana Kavatagi', class: '5-C', subject: 'Research Methodology and IPR'},
     {day:'Wednesday',period:7,teacher:'Ms.Babitha Poojary',class:'5-C',subject:'National Service Schema'},
    { day: 'Thursday', period: 1, teacher: 'Ms. Preethi M', class: '5-C', subject: 'Web Technology Lab'},
     { day: 'Thursday', period: 2, teacher: 'Ms. Preethi M', class: '5-C', subject: 'Web Technology Lab'},
    { day: 'Thursday', period: 3, teacher: 'Mr. Chandrashekar Rao Kuthyar', class: '5-C', subject: 'Software Engineering & Project Management'},
    { day: 'Thursday', period: 4, teacher: 'Ms. Sowmya N H', class: '5-C', subject: 'Theory of Computation'},
    { day: 'Thursday', period: 5, teacher: 'Ms. Rukmini Bhat B', class: '5-C', subject: 'Mini Project'},
    { day: 'Thursday', period: 6, teacher: 'Ms. Rukmini Bhat B', class: '5-C', subject: 'Mini Project'},
    { day: 'Thursday', period: 7, teacher: 'Ms. Rukmini Bhat B', class: '5-C', subject: 'Mini Project'},
    { day: 'Friday', period: 1, teacher: 'Ms. M. S. Rajeshwari', class: '5-C', subject: 'Computer Networks'},
    { day: 'Friday', period: 2, teacher: 'Ms. Sowmya N H', class: '5-C', subject: 'Theory of Computation'},
    { day: 'Friday', period: 3, teacher: 'Training Faculty', class: '5-C', subject: 'Placement Training'},
    { day: 'Friday', period: 4, teacher: 'Training Faculty', class: '5-C', subject: 'Placement Training'},
    { day: 'Friday', period: 5, teacher: 'Ms. R. Soundharya', class: '5-C', subject: 'Computer Graphics'},
    { day: 'Friday', period: 5, teacher: 'Dr. Bharti Panjwani', class: '5-C', subject: 'Artificial Intelligence'},
    {day: 'Friday',period:6, teacher: 'Ms. M. S. Rajeshwari', class: '5-C', subject: 'Computer Networks Lab'},
    {day: 'Friday',period:7, teacher: 'Ms. M. S. Rajeshwari', class: '5-C', subject: 'Computer Networks Lab'},
    
];

let dbAbsenceRequests = [];
let nextAbsenceId = 1;

// --- UTILITY FUNCTIONS ---
const buildTimetableFromSlots = (slots, days, periods) => {
    const timetable = {};
    days.forEach(day => {
        timetable[day] = [];
        for (let i = 1; i <= periods.length; i++) {
            const slot = slots.find(s => s.day === day && s.period === i);
            if (slot) {
                timetable[day].push({
                    class: slot.class,
                    subject: slot.subject,
                    teacher: slot.teacher,
                    isSubstitute: !!slot.isSubstitute,
                    originalTeacher: slot.originalTeacher
                });
            } else {
                timetable[day].push({
                    class: 'Free',
                    subject: 'Free Period',
                    teacher: null,
                    isSubstitute: false,
                    originalTeacher: undefined
                });
            }
        }
    });
    return timetable;
};

const filterSlotsByClass = (masterSlots, classIdentifier) => {
    return masterSlots.filter(slot => slot.class === classIdentifier);
};

const buildClassTimetableFromSlots = (masterSlots, classIdentifier, days, periods) => {
    const timetable = {};
    days.forEach(day => {
        timetable[day] = [];
        for (let i = 1; i <= periods.length; i++) {
            const slotsForPeriod = masterSlots.filter(
                s => s.day === day && s.period === i && s.class === classIdentifier
            );
            if (slotsForPeriod.length === 0) {
                timetable[day].push({
                    class: classIdentifier,
                    subject: 'Free Period',
                    teacher: null,
                    isSubstitute: false,
                    originalTeacher: undefined,
                });
            } else if (slotsForPeriod.length === 1) {
                const slot = slotsForPeriod[0];
                timetable[day].push({
                    class: slot.class,
                    subject: slot.subject,
                    teacher: slot.teacher,
                    isSubstitute: !!slot.isSubstitute,
                    originalTeacher: slot.originalTeacher,
                });
            } else {
                const subjects = Array.from(new Set(slotsForPeriod.map(s => s.subject)));
                const teachers = Array.from(new Set(slotsForPeriod.map(s => s.teacher)));
                timetable[day].push({
                    class: classIdentifier,
                    subject: subjects.join(' / '),
                    teacher: teachers.join(' / '),
                    isSubstitute: false,
                    originalTeacher: undefined,
                });
            }
        }
    });
    return timetable;
};

// --- BUILD TIMETABLES ---
const dbTimetable3A = buildClassTimetableFromSlots(dbMasterTimetableSlots, '3-A', daysOfWeek, periods);
const dbTimetable3B = buildClassTimetableFromSlots(dbMasterTimetableSlots, '3-B', daysOfWeek, periods);
const dbTimetable3C = buildClassTimetableFromSlots(dbMasterTimetableSlots, '3-C', daysOfWeek, periods);
const dbTimetable5A = buildClassTimetableFromSlots(dbMasterTimetableSlots, '5-A', daysOfWeek, periods);
const dbTimetable5B = buildClassTimetableFromSlots(dbMasterTimetableSlots, '5-B', daysOfWeek, periods);
const dbTimetable5C = buildClassTimetableFromSlots(dbMasterTimetableSlots, '5-C', daysOfWeek, periods);
const masterTimetable = buildTimetableFromSlots(dbMasterTimetableSlots, daysOfWeek, periods);
const uniqueSubjects = Array.from(new Set(dbMasterTimetableSlots.map(slot => slot.subject)));

// Populate teacher subject expertise from master timetable slots
const teacherSubjectsMap = {};
dbMasterTimetableSlots.forEach(slot => {
    if (!teacherSubjectsMap[slot.teacher]) {
        teacherSubjectsMap[slot.teacher] = new Set();
    }
    teacherSubjectsMap[slot.teacher].add(slot.subject);
});
dbTeachers.forEach(teacher => {
    const subjectsSet = teacherSubjectsMap[teacher.name];
    teacher.subjects = subjectsSet ? Array.from(subjectsSet) : [];
});

// --- API ENDPOINTS ---

app.get('/', (req, res) => {
    res.json({ message: 'Intelligent Timetable Management System API is running!' });
});

app.get('/api/initial-data', async (req, res) => {
    try {
        // Fetch all timetable slots
        const slots = await TimetableSlot.find();
        const slotsArray = slots.map(slot => slot.toObject());

        // Build timetables
        const timetables = {
            sem3a: buildClassTimetableFromSlots(slotsArray, '3-A', daysOfWeek, periods),
            sem3b: buildClassTimetableFromSlots(slotsArray, '3-B', daysOfWeek, periods),
            sem3c: buildClassTimetableFromSlots(slotsArray, '3-C', daysOfWeek, periods),
            sem5a: buildClassTimetableFromSlots(slotsArray, '5-A', daysOfWeek, periods),
            sem5b: buildClassTimetableFromSlots(slotsArray, '5-B', daysOfWeek, periods),
            sem5c: buildClassTimetableFromSlots(slotsArray, '5-C', daysOfWeek, periods),
        };
        const masterTimetableData = buildTimetableFromSlots(slotsArray, daysOfWeek, periods);

        // Fetch teachers and populate subjects
        const users = await User.find({ role: { $in: ['Teacher', 'Admin'] } });
        const teachers = users.map(u => ({ id: u.teacherId, name: u.name, subjects: [] }));

        const teacherSubjectsMap = {};
        slotsArray.forEach(slot => {
            if (!teacherSubjectsMap[slot.teacher]) {
                teacherSubjectsMap[slot.teacher] = new Set();
            }
            teacherSubjectsMap[slot.teacher].add(slot.subject);
        });
        teachers.forEach(teacher => {
            const subjectsSet = teacherSubjectsMap[teacher.name];
            teacher.subjects = subjectsSet ? Array.from(subjectsSet) : [];
        });

        // Unique subjects
        const uniqueSubjects = Array.from(new Set(slotsArray.map(slot => slot.subject)));

        // Absence requests
        const absenceRequests = await AbsenceRequest.find();

        res.json({
            timetables,
            masterTimetable: masterTimetableData,
            teachers,
            uniqueSubjects,
            daysOfWeek,
            periods: periods.map(p => ({id: p})),
            absenceRequests,
        });
    } catch (error) {
        console.error('Error fetching initial data:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

// TEMP: Clear all absence requests so the Absence Dashboard is empty (for demo/reset)
app.post('/api/reset-absence-requests', async (req, res) => {
    try {
        await AbsenceRequest.deleteMany({});
        res.json({ message: 'All absence requests cleared.' });
    } catch (error) {
        console.error('Error clearing absence requests:', error);
        res.status(500).json({ message: 'Failed to clear absence requests.' });
    }
});

// TEMP: Reset timetable slots back to original hardcoded dbMasterTimetableSlots for demo
app.post('/api/reset-timetable', async (req, res) => {
    try {
        // Clear all current timetable slots (including any substitutes that were saved earlier)
        await TimetableSlot.deleteMany({});

        // Re-insert original master timetable slots from in-memory data
        await TimetableSlot.insertMany(dbMasterTimetableSlots);

        // Rebuild timetables just like in /api/initial-data
        const slots = await TimetableSlot.find();
        const slotsArray = slots.map(slot => slot.toObject());

        const timetables = {
            sem3a: buildClassTimetableFromSlots(slotsArray, '3-A', daysOfWeek, periods),
            sem3b: buildClassTimetableFromSlots(slotsArray, '3-B', daysOfWeek, periods),
            sem3c: buildClassTimetableFromSlots(slotsArray, '3-C', daysOfWeek, periods),
            sem5a: buildClassTimetableFromSlots(slotsArray, '5-A', daysOfWeek, periods),
            sem5b: buildClassTimetableFromSlots(slotsArray, '5-B', daysOfWeek, periods),
            sem5c: buildClassTimetableFromSlots(slotsArray, '5-C', daysOfWeek, periods),
        };
        const masterTimetableData = buildTimetableFromSlots(slotsArray, daysOfWeek, periods);

        res.json({
            message: 'Timetable reset to original master data.',
            timetables,
            masterTimetable: masterTimetableData,
        });
    } catch (error) {
        console.error('Error resetting timetable:', error);
        res.status(500).json({ message: 'Failed to reset timetable.' });
    }
});

app.post('/api/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        const user = await User.findOne({ email, password });
        if (user) {
            res.json(user);
        } else {
            res.status(401).json({ message: 'Invalid credentials' });
        }
    } catch (error) {
        console.error('Login error:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

app.patch('/api/timetable', async (req, res) => {
    const { day, period, newSlotData } = req.body;
    
    // Find the master slot to update. We need the class name for this.
    // The newSlotData should contain the class.
    const className = newSlotData.class;

    if (!className) {
        return res.status(400).json({ message: 'Class name is required in newSlotData.' });
    }

    try {
        const slot = await TimetableSlot.findOne({ day, period, class: className });

        if (!slot) {
            return res.status(404).json({ message: 'Slot not found in master timetable.' });
        }

        if (newSlotData.teacher !== undefined) {
            slot.teacher = newSlotData.teacher;
        }
        if (newSlotData.subject !== undefined) {
            slot.subject = newSlotData.subject;
        }
        if (newSlotData.isSubstitute !== undefined) {
            slot.isSubstitute = newSlotData.isSubstitute;
        }
        if (newSlotData.originalTeacher !== undefined) {
            slot.originalTeacher = newSlotData.originalTeacher;
        }

        await slot.save();

        // Rebuild all timetables since the master data has changed.
        // This is inefficient but simple for an in-memory setup.
        const slots = await TimetableSlot.find();
        const slotsArray = slots.map(s => s.toObject());
        const allTimetables = {
            sem3a: buildClassTimetableFromSlots(slotsArray, '3-A', daysOfWeek, periods),
            sem3b: buildClassTimetableFromSlots(slotsArray, '3-B', daysOfWeek, periods),
            sem3c: buildClassTimetableFromSlots(slotsArray, '3-C', daysOfWeek, periods),
            sem5a: buildClassTimetableFromSlots(slotsArray, '5-A', daysOfWeek, periods),
            sem5b: buildClassTimetableFromSlots(slotsArray, '5-B', daysOfWeek, periods),
            sem5c: buildClassTimetableFromSlots(slotsArray, '5-C', daysOfWeek, periods),
        };
        const newMaster = buildTimetableFromSlots(slotsArray, daysOfWeek, periods);

        // This endpoint should ideally return the whole new state or the specific timetable.
        // Returning the new master for simplicity in this version.
        res.json(newMaster);
    } catch (error) {
        console.error('Error updating timetable:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/absence-requests', async (req, res) => {
    try {
        const { absentTeacherId, absentTeacherName, day, period, slot, reasoning, absenceDate } = req.body;

        if (!absentTeacherId || !absentTeacherName || typeof period !== 'number' || !slot || !slot.class || !slot.subject || !absenceDate) {
            return res.status(400).json({ message: 'Invalid absence request data.' });
        }

        const parsedDate = new Date(absenceDate);
        if (isNaN(parsedDate.getTime())) {
            return res.status(400).json({ message: 'Invalid absenceDate provided.' });
        }

        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const dateOnly = new Date(parsedDate);
        dateOnly.setHours(0, 0, 0, 0);

        if (dateOnly < today) {
            return res.status(400).json({ message: 'Cannot create absence request for a past date.' });
        }

        const weekday = dateOnly.toLocaleDateString('en-US', { weekday: 'long' });
        if (!daysOfWeek.includes(weekday)) {
            return res.status(400).json({ message: 'Cannot create absence request for a weekend.' });
        }

        const newRequest = new AbsenceRequest({
            absentTeacherId,
            absentTeacherName,
            day: weekday,
            period,
            slot: {
                class: slot.class,
                subject: slot.subject,
                teacher: slot.teacher,
            },
            reasoning,
            id: nextAbsenceId++,
            absenceDate: dateOnly,
            status: 'PENDING_ADMIN_ACTION',
        });

        await newRequest.save();

        // Notify HOD about the new absence request
        await notifyHodOfNewRequest(newRequest);

        res.status(201).json(newRequest);
    } catch (error) {
        console.error('Error creating absence request:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/absence-requests/tomorrow', async (req, res) => {
    const { user, reason } = req.body;
    if (!user || !user.name) {
        return res.status(400).json({ message: "Invalid user provided." });
    }

    const today = new Date();
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowDay = tomorrow.toLocaleDateString('en-US', { weekday: 'long' });

    if (!daysOfWeek.includes(tomorrowDay)) {
      return res.status(400).json({ message: "Cannot report absence for a weekend." });
    }

    const teacherClasses = dbMasterTimetableSlots.filter(slot => slot.day === tomorrowDay && slot.teacher === user.name);

    if (teacherClasses.length === 0) {
        return res.status(404).json({ message: "You have no classes scheduled for tomorrow." });
    }

    const createdRequests = [];

    try {
        for (const slot of teacherClasses) {
            const newRequest = new AbsenceRequest({
                absentTeacherId: user.teacherId,
                absentTeacherName: user.name,
                day: tomorrowDay,
                period: slot.period,
                slot: { class: slot.class, subject: slot.subject, teacher: slot.teacher },
                reasoning: reason,
                id: nextAbsenceId++,
                absenceDate: tomorrow,
                status: 'PENDING_ADMIN_ACTION',
            });
            await newRequest.save();
            createdRequests.push(newRequest);

            // Notify HOD about each new absence request for tomorrow
            await notifyHodOfNewRequest(newRequest);
        }

        res.status(201).json(createdRequests);
    } catch (error) {
        console.error('Error creating absence requests for tomorrow:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/absence-requests/full-day', async (req, res) => {
    const { teacherName, absenceDate, reason } = req.body;

    if (!teacherName || !absenceDate) {
        return res.status(400).json({ message: "Teacher name and absenceDate are required." });
    }

    const parsedDate = new Date(absenceDate);
    if (isNaN(parsedDate.getTime())) {
        return res.status(400).json({ message: "Invalid absenceDate provided." });
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const dateOnly = new Date(parsedDate);
    dateOnly.setHours(0, 0, 0, 0);

    if (dateOnly < today) {
        return res.status(400).json({ message: "Cannot report full-day absence for a past date." });
    }

    const day = dateOnly.toLocaleDateString('en-US', { weekday: 'long' });

    if (!daysOfWeek.includes(day)) {
        return res.status(400).json({ message: "Cannot report full-day absence for a weekend." });
    }

    const user = dbUsers.find(u => u.name === teacherName && u.teacherId);
    if (!user) {
        return res.status(404).json({ message: "Teacher not found." });
    }

    const teacherClasses = dbMasterTimetableSlots.filter(slot => slot.day === day && slot.teacher === teacherName);

    if (teacherClasses.length === 0) {
        return res.status(404).json({ message: `${teacherName} has no classes scheduled on ${day}.` });
    }

    const createdRequests = [];

    try {
        for (const slot of teacherClasses) {
            const newRequest = new AbsenceRequest({
                absentTeacherId: user.teacherId,
                absentTeacherName: teacherName,
                day,
                period: slot.period,
                slot: { class: slot.class, subject: slot.subject, teacher: slot.teacher },
                reasoning: reason,
                id: nextAbsenceId++,
                absenceDate: dateOnly,
                status: 'PENDING_ADMIN_ACTION',
            });
            await newRequest.save();
            createdRequests.push(newRequest);
        }

        const emailSubject = `Full-day absence reported: ${teacherName} on ${day}`;
        const details = createdRequests
          .map(r => `Class ${r.slot.class} - ${r.slot.subject} (Period ${r.period})`)
          .join('\n');
        const emailText = [
          `Teacher: ${teacherName}`,
          `Day: ${day}`,
          `Reason: ${reason || 'Not provided'}`,
          '',
          'Affected classes:',
          details,
        ].join('\n');
        sendHodAbsenceEmail(emailSubject, emailText);

        res.status(201).json(createdRequests);
    } catch (error) {
        console.error('Error creating full-day absence requests:', error);
        res.status(500).json({ message: 'Server error' });
    }
});


app.patch('/api/absence-requests/:id', async (req, res) => {
    const { id } = req.params;
    const updates = { ...req.body };
    delete updates.id;
    delete updates.timestamp;

    try {
        const originalRequest = await AbsenceRequest.findOne({ id: parseInt(id) });
        if (!originalRequest) {
            return res.status(404).json({ message: 'Request not found' });
        }

        const updatedRequest = await AbsenceRequest.findOneAndUpdate(
            { id: parseInt(id) },
            updates,
            { new: true }
        );

        if (!updatedRequest) {
            return res.status(404).json({ message: 'Request not found after update' });
        }

        // Handle different status updates
        if (updates.status === 'PENDING_SUBSTITUTE_RESPONSE' && updatedRequest.requestedSubstituteTeacherId) {
            // Send email to substitute teacher
            const substituteUser = await User.findOne({ teacherId: updatedRequest.requestedSubstituteTeacherId });
            if (substituteUser && substituteUser.email) {
                const absenceDateStr = updatedRequest.absenceDate
                    ? new Date(updatedRequest.absenceDate).toLocaleDateString()
                    : 'N/A';

                const emailSubject = `Substitution request: ${updatedRequest.absentTeacherName} on ${updatedRequest.day}, Period ${updatedRequest.period}`;
                const emailTextLines = [
                  `Dear ${substituteUser.name},`,
                  '',
                  `You have been requested to substitute for ${updatedRequest.absentTeacherName}.`,
                  `Class: ${updatedRequest.slot.class}`,
                  `Subject: ${updatedRequest.slot.subject}`,
                  `Day: ${updatedRequest.day}`,
                  `Date: ${absenceDateStr}`,
                  `Period: ${updatedRequest.period}`,
                  `Reason: ${updatedRequest.reasoning || 'Not provided'}`,
                  '',
                  'Please log in to the Timetable Management System to accept or decline this request.',
                  '',
                  `Login link: ${APP_HOST_URL}`,
                  '',
                  'Your login credentials for this system are:',
                  `Email: ${substituteUser.email}`,
                  `Password: ${substituteUser.password}`,
                ];
                sendSubstituteRequestEmail(substituteUser.email, emailSubject, emailTextLines.join('\n'));
            }
        } 
        // Check if status changed to SUBSTITUTE_ACCEPTED or SUBSTITUTE_DECLINED
        else if ((updates.status === 'SUBSTITUTE_ACCEPTED' || updates.status === 'SUBSTITUTE_DECLINED') && 
                originalRequest.status === 'PENDING_SUBSTITUTE_RESPONSE') {
            
            // Always send mail to configured HOD email; do not depend on User role
            const hodEmail = process.env.HOD_EMAIL || 'hod.cs@sode-edu.in';
            if (hodEmail) {
                const absenceDateStr = updatedRequest.absenceDate
                    ? new Date(updatedRequest.absenceDate).toLocaleDateString()
                    : 'N/A';
                const action = updates.status === 'SUBSTITUTE_ACCEPTED' ? 'ACCEPTED' : 'DECLINED';
                const emailSubject = `Substitution Request ${action}: ${updatedRequest.absentTeacherName} on ${updatedRequest.day} (${absenceDateStr}), Period ${updatedRequest.period}`;
                
                let emailTextLines = [
                    `Dear HOD,`,
                    '',
                    `The substitution request has been ${action.toLowerCase()}:`,
                    ``,
                    `Absent Teacher: ${updatedRequest.absentTeacherName}`,
                    `Substitute Teacher: ${updatedRequest.requestedSubstituteTeacherName}`,
                    `Class: ${updatedRequest.slot.class}`,
                    `Subject: ${updatedRequest.slot.subject}`,
                    `Day: ${updatedRequest.day}`,
                    `Date: ${absenceDateStr}`,
                    `Period: ${updatedRequest.period}`,
                    `Reason: ${updatedRequest.reasoning || 'Not provided'}`,
                    ''
                ];

                if (updates.status === 'SUBSTITUTE_ACCEPTED') {
                    emailTextLines.push('The substitute teacher has accepted the request. Please log in to the system to confirm the assignment.');
                } else {
                    emailTextLines.push('The substitute teacher has declined the request. Please log in to find another substitute.');
                }

                // Try to fetch HOD user to include login credentials
                try {
                    const hodUser = await User.findOne({ email: hodEmail });
                    emailTextLines.push(
                        '',
                        `Login link: ${APP_HOST_URL}`
                    );
                    if (hodUser && hodUser.email && hodUser.password) {
                        emailTextLines.push(
                            '',
                            'Your login credentials for this system are:',
                            `Email: ${hodUser.email}`,
                            `Password: ${hodUser.password}`
                        );
                    }
                } catch (hodErr) {
                    console.error('Error fetching HOD user for status update email:', hodErr);
                }

                sendSubstituteRequestEmail(hodEmail, emailSubject, emailTextLines.join('\n'));
            }
        }
        // When the substitute has been assigned and timetable is updated, notify students of that class by email
        else if (updates.status === 'ASSIGNED' && originalRequest.status === 'SUBSTITUTE_ACCEPTED') {
            try {
                const className = originalRequest.slot.class;
                const day = originalRequest.day;
                const periodNumber = originalRequest.period;
                const absenceDateStr = originalRequest.absenceDate
                    ? new Date(originalRequest.absenceDate).toLocaleDateString()
                    : 'N/A';

                // Fetch the updated timetable slot from MongoDB to get the final subject/teacher
                const updatedSlot = await TimetableSlot.findOne({
                    day,
                    period: periodNumber,
                    class: className,
                });

                const originalTeacher = originalRequest.absentTeacherName;
                const originalSubject = originalRequest.slot.subject;

                const newTeacher = updatedRequest.assignedSubstituteTeacherName
                    || updatedRequest.requestedSubstituteTeacherName
                    || (updatedSlot ? updatedSlot.teacher : undefined)
                    || 'Substitute Teacher';

                const newSubject = updatedSlot ? updatedSlot.subject : originalSubject;

                const students = await User.find({ role: 'Student', className });

                const emailSubject = `Timetable updated for ${className}: ${day}, ${absenceDateStr}, Period ${periodNumber}`;

                for (const student of students) {
                    if (!student.email) continue;

                    const emailLines = [
                        `Dear ${student.name},`,
                        '',
                        `Your timetable has been updated for ${day} (${absenceDateStr}), Period ${periodNumber} (${className}).`,
                        '',
                        `Previous teacher: ${originalTeacher} (${originalSubject})`,
                        `Substitute teacher: ${newTeacher} (${newSubject})`,
                        '',
                        `Login link: ${APP_HOST_URL}`,
                        '',
                        'Your login credentials for this system are:',
                        `Email: ${student.email}`,
                        `Password: ${student.password}`,
                        '',
                        'You can view the updated timetable on the website.',
                    ];

                    await sendSubstituteRequestEmail(student.email, emailSubject, emailLines.join('\n'));
                }
            } catch (notifyError) {
                console.error('Error sending student timetable update emails:', notifyError);
            }
        }

        res.json(updatedRequest);
    } catch (error) {
        console.error('Error updating absence request:', error);
        res.status(500).json({ message: 'Server error' });
    }
});

app.post('/api/find-substitute', async (req, res) => {
    const { day, period, subject, absentTeacherId, className, excludeTeacherName, excludeTeacherNames } = req.body;

    const busyTeachers = new Set(
        dbMasterTimetableSlots
            .filter(slot => slot.day === day && slot.period === period)
            .map(slot => slot.teacher)
    );

    const normalizedExcludeSet = new Set();

    if (Array.isArray(excludeTeacherNames)) {
        excludeTeacherNames.forEach(name => {
            if (typeof name === 'string') {
                normalizedExcludeSet.add(name.trim().toLowerCase());
            }
        });
    }

    if (excludeTeacherName && typeof excludeTeacherName === 'string') {
        normalizedExcludeSet.add(excludeTeacherName.trim().toLowerCase());
    }

    const availableTeachers = dbTeachers
        .filter(teacher => {
            const teacherNameNormalized = (teacher.name || '').trim().toLowerCase();
            return (
                teacher.id !== absentTeacherId &&
                !normalizedExcludeSet.has(teacherNameNormalized) &&
                !busyTeachers.has(teacher.name)
            );
        })
        .map(t => ({ name: t.name, subjects: t.subjects || [] }));

    if (availableTeachers.length === 0) {
        return res.status(404).json({ message: "No teachers are available for substitution at this time." });
    }
 
    // Teachers who already teach this class (e.g., 3-A) somewhere else, but are free this period
    let classSpecificCandidates = [];
    if (className) {
        const classTeachers = new Set(
            dbMasterTimetableSlots
                .filter(slot => slot.class === className)
                .map(slot => slot.teacher)
        );

        classSpecificCandidates = availableTeachers.filter(t => classTeachers.has(t.name));
    }

    const buildClassBasedResponse = () => {
        if (!className || !classSpecificCandidates.length) return null;
        const selection = classSpecificCandidates[0];
        return {
            substituteTeacherName: selection.name,
            reasoning: `${selection.name} already teaches ${className} in other periods and is free now, so they can take this class (subject can differ).`
        };
    };

    const buildFallbackResponse = () => {
        const subjectMatches = availableTeachers.filter(t => t.subjects.includes(subject));
        const selection = subjectMatches[0] || availableTeachers[0];
        const reasoning = subjectMatches.length > 0
            ? `${selection.name} already teaches ${subject}, so they can seamlessly cover the class.`
            : `${selection.name} is free during this period and can handle CSE classes.`;
        return {
            substituteTeacherName: selection.name,
            reasoning: reasoning
        };
    };

    const classBased = buildClassBasedResponse();
    if (classBased) {
        return res.json(classBased);
    }

    if (!ai) {
        return res.json(buildFallbackResponse());
    }

    const prompt = `
        You are an intelligent timetable management assistant for a college (SMVITM).
        Your task is to find the best substitute teacher.

        CONTEXT:
        - Subject of the class: ${subject}
        - Day and Period: ${day}, Period ${period}

        LIST OF AVAILABLE TEACHERS (who have a free period now):
        ${JSON.stringify(availableTeachers, null, 2)}

        YOUR TASK:
        Analyze the list and find the best substitute.
        Prioritize teachers whose subjects include "${subject}". If multiple teachers match, pick one.
        If no exact match is found, select any other available teacher who is suitable for a CSE department class.
        Provide a brief, helpful reason for your choice.
        Respond with ONLY a JSON object matching the required schema.
    `;

    try {
         const response = await ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: prompt,
            config: {
                responseMimeType: 'application/json',
                responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                        substituteTeacherName: { type: Type.STRING },
                        reasoning: { type: Type.STRING }
                    },
                    required: ['substituteTeacherName', 'reasoning'],
                },
            }
        });
        
        const jsonText = (response.text || '').trim();
        const parsedResult = JSON.parse(jsonText);

        res.json(parsedResult);

    } catch (error) {
        console.error("Gemini API Error:", error);
        res.json(buildFallbackResponse());
    }
});


const PORT = 3001;
app.listen(PORT, () => {
  console.log(`Backend server running on http://localhost:${PORT}`);
});
