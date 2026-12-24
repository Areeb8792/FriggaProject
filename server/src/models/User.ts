import mongoose, { Schema } from 'mongoose';

export interface UserDocumentAttrs {
  githubId: number;
  login: string;
  name: string | null;
  avatarUrl: string | null;
  lastLoginAt: Date;
}

const userSchema = new Schema(
  {
    githubId: {
      type: Number,
      required: true,
      unique: true,
      min: 1,
    },
    login: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    name: {
      type: String,
      default: null,
      trim: true,
      maxlength: 200,
    },
    avatarUrl: {
      type: String,
      default: null,
      maxlength: 512,
    },
    lastLoginAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
    bufferCommands: false,
  },
);

export const UserModel = mongoose.model('User', userSchema);
