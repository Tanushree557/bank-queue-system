const express = require("express");
const bodyParser = require("body-parser");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(bodyParser.json());
app.use(express.static("public"));

let tokenNumber = 100;
let customerId = 1000;
let queue = [];
let completed = [];
let currentToken = null;

const AVG_TIME = 10;

// -----------------------------
// HELPER: CALCULATE AGE
// -----------------------------
function calculateAge(dob) {
    if (!dob) return null;

    const birthDate = new Date(dob);
    const today = new Date();

    let age = today.getFullYear() - birthDate.getFullYear();
    const monthDiff = today.getMonth() - birthDate.getMonth();

    if (
        monthDiff < 0 ||
        (monthDiff === 0 && today.getDate() < birthDate.getDate())
    ) {
        age--;
    }

    return age;
}

// -----------------------------
// HELPER: SORT QUEUE
// RULE:
// 1. Earlier visit date first
// 2. Approved priority first
// 3. Smaller token first
// -----------------------------
function sortQueue() {
    queue.sort((a, b) => {
        // 1. Visit date comparison
        if (a.visitDate < b.visitDate) return -1;
        if (a.visitDate > b.visitDate) return 1;

        // 2. Priority approved
        if (a.priorityApproved && !b.priorityApproved) return -1;
        if (!a.priorityApproved && b.priorityApproved) return 1;

        // 3. Token order
        const tokenA = parseInt(a.token.replace("A", ""));
        const tokenB = parseInt(b.token.replace("A", ""));
        return tokenA - tokenB;
    });
}

// -----------------------------
// HELPER: UPDATE QUEUE DETAILS
// -----------------------------
function updateQueueDetails() {
    sortQueue();

    queue.forEach((customer, index) => {
        customer.peopleBefore = index;
        customer.estimatedTime = index * AVG_TIME;
    });
}

// -----------------------------
// CREATE ACCOUNT + GET TOKEN
// -----------------------------
app.post("/create-account", (req, res) => {
    const {
        fullName,
        phone,
        email,
        accountType,
        bankName,
        place,
        dob,
        visitDate,
        priorityRequest,
        priorityReason
    } = req.body;

    if (!fullName || !phone || !email || !accountType || !bankName || !place || !dob || !visitDate) {
        return res.status(400).json({
            message: "Please fill all required fields"
        });
    }

    if (priorityRequest === "Yes" && !priorityReason) {
        return res.status(400).json({
            message: "Please enter Priority Reason"
        });
    }

    tokenNumber++;
    customerId++;

    const age = calculateAge(dob);

    const customer = {
        customerId: "CUST" + customerId,
        token: "A" + tokenNumber,
        fullName,
        phone,
        email,
        accountType,
        bankName,
        place,
        dob,
        age,
        visitDate,
        priorityRequest: priorityRequest || "No",
        priorityReason: priorityReason || "",
        priorityApproved: false,
        priorityStatus: priorityRequest === "Yes" ? "Pending Approval" : "Normal",
        status: "Waiting"
    };

    queue.push(customer);
    updateQueueDetails();

    res.json({
        message: "Account request created successfully",
        customer
    });
});

// -----------------------------
// GET LIVE QUEUE
// -----------------------------
app.get("/queue", (req, res) => {
    updateQueueDetails();

    res.json({
        currentToken,
        waitingCount: queue.length,
        queue
    });
});

// -----------------------------
// CALL NEXT TOKEN (ADMIN)
// -----------------------------
app.post("/next", (req, res) => {
    updateQueueDetails();

    if (queue.length === 0) {
        currentToken = null;
        return res.json({ message: "No customers in queue" });
    }

    if (currentToken) {
        currentToken.status = "Completed";
        completed.push(currentToken);
    }

    currentToken = queue.shift();
    currentToken.status = "Called";

    updateQueueDetails();

    // Alerts for others
    let alerts = [];

    queue.forEach((customer, index) => {
        if (index === 0) {
            alerts.push({
                phone: customer.phone,
                token: customer.token,
                type: "Next Ready",
                message: `Your token ${customer.token} is next. Please be ready to visit ${customer.bankName}, ${customer.place} on ${customer.visitDate}.`
            });
        } else if (index === 1 || index === 2) {
            alerts.push({
                phone: customer.phone,
                token: customer.token,
                type: "Approaching",
                message: `Your token ${customer.token} is approaching. Please get ready for your visit to ${customer.bankName}, ${customer.place} on ${customer.visitDate}.`
            });
        }
    });

    // Current active alert
    const activeMessage = {
        phone: currentToken.phone,
        token: currentToken.token,
        type: "Active",
        message: `Your token ${currentToken.token} is now active. Please proceed to ${currentToken.bankName}, ${currentToken.place} on ${currentToken.visitDate}.`
    };

    res.json({
        message: "Next token called",
        currentToken,
        alerts,
        activeMessage,
        remainingQueue: queue
    });
});

// -----------------------------
// SEARCH TOKEN
// -----------------------------
app.get("/search/:token", (req, res) => {
    const token = req.params.token.toUpperCase();

    if (currentToken && currentToken.token === token) {
        return res.json({
            found: true,
            customer: currentToken,
            message: "Your token is currently active"
        });
    }

    const customer = queue.find(c => c.token === token);

    if (!customer) {
        return res.json({
            found: false,
            message: "Token not found"
        });
    }

    res.json({
        found: true,
        customer,
        message: "Token found successfully"
    });
});

// -----------------------------
// CANCEL TOKEN
// -----------------------------
app.post("/cancel/:token", (req, res) => {
    const token = req.params.token.toUpperCase();

    const oldLength = queue.length;
    queue = queue.filter(c => c.token !== token);

    if (queue.length === oldLength) {
        return res.json({
            success: false,
            message: "Token not found or already called"
        });
    }

    updateQueueDetails();

    res.json({
        success: true,
        message: `Token ${token} cancelled successfully`
    });
});

// -----------------------------
// APPROVE PRIORITY (ADMIN)
// -----------------------------
app.post("/approve-priority/:token", (req, res) => {
    const token = req.params.token.toUpperCase();

    const index = queue.findIndex(c => c.token === token);

    if (index === -1) {
        return res.json({
            success: false,
            message: "Token not found"
        });
    }

    const customer = queue[index];

    if (customer.priorityRequest !== "Yes") {
        return res.json({
            success: false,
            message: "This customer did not request priority"
        });
    }

    if (customer.age !== null && customer.age >= 60) {
        customer.priorityApproved = true;
        customer.priorityStatus = "Approved - Senior Citizen";
    } else if (
        customer.priorityReason.toLowerCase().includes("medical") ||
        customer.priorityReason.toLowerCase().includes("disability") ||
        customer.priorityReason.toLowerCase().includes("urgent")
    ) {
        customer.priorityApproved = true;
        customer.priorityStatus = "Approved - Special Case";
    } else {
        return res.json({
            success: false,
            message: "Priority request does not meet approval conditions"
        });
    }

    queue[index] = customer;
    updateQueueDetails();

    res.json({
        success: true,
        message: `Priority approved for ${token}`,
        customer
    });
});

// -----------------------------
// CLEAR QUEUE
// -----------------------------
app.post("/clear-queue", (req, res) => {
    queue = [];
    currentToken = null;

    res.json({
        message: "Queue cleared successfully"
    });
});

// -----------------------------
// HOME PAGE
// -----------------------------
app.get("/", (req, res) => {
    res.sendFile(__dirname + "/public/index.html");
});

// -----------------------------
// SERVER START
// -----------------------------
app.listen(3000, () => {
    console.log("Server running at http://localhost:3000");
});