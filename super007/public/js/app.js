import { CustomerUI } from './customer.js';
import { StaffUI } from './staff.js';
import { OwnerUI } from './owner.js';

const customer = new CustomerUI();
const staff = new StaffUI();
const owner = new OwnerUI();

customer.init();
staff.init();
owner.init();

