const { chromium } = require('playwright');

async function fillSurvey(dateInputStr, timeStr, restaurantCode = '20164') {
    // Normalize date format from YYYY.MM.DD. or DD/MM/YYYY to DD/MM/YYYY
    let dateStr = dateInputStr;
    const ymdMatch = dateInputStr.match(/(\d{4})[\.\-\/](\d{2})[\.\-\/](\d{2})\.?/);
    if (ymdMatch) {
        dateStr = `${ymdMatch[3]}/${ymdMatch[2]}/${ymdMatch[1]}`;
    }
    
    console.log(`Starting survey automation... Date: ${dateStr}, Time: ${timeStr}`);
    
    // We launch headless: false so the browser remains open at the end
    const browser = await chromium.launch({ headless: false }); 
    const context = await browser.newContext();
    const page = await context.newPage();
    
    console.log('Navigating to the website...');
    // The redirect URL that actually loads the Qualtrics form
    await page.goto('https://rbixm.qualtrics.com/jfe/form/SV_9MHgHFvPm0OEHr0?CountryCode=HUN&Q_Language=HU&PT=1');
    await page.waitForTimeout(2000);
    
    console.log('Entering restaurant code...');
    await page.waitForSelector('[id="QR~QID4"]', { timeout: 10000 });
    await page.fill('[id="QR~QID4"]', restaurantCode);
    await page.click('#NextButton');
    
    console.log('Entering date and time...');
    await page.waitForSelector('[id="QR~QID118~2"]', { timeout: 10000 });
    
    // Time format parsing
    const [hourStr, minStr] = timeStr.split(':');
    let hour = parseInt(hourStr, 10);
    let ampm = 'DE'; // DE = Délelőtt
    if (hour >= 12) {
        if (hour > 12) hour -= 12;
        ampm = 'DU'; // DU = Délután
    }
    if (hour === 0) {
        hour = 12;
    }
    
    let formattedHour = hour < 10 ? `0${hour}` : `${hour}`;
    let formattedMin = parseInt(minStr, 10).toString(); 
    
    // Handle readonly date input by setting value via JS
    await page.evaluate((dateStr) => {
        const dateInput = document.getElementById('QR~QID118~2');
        if (dateInput) {
            dateInput.removeAttribute('readonly');
            dateInput.value = dateStr;
            dateInput.dispatchEvent(new Event('input', { bubbles: true }));
            dateInput.dispatchEvent(new Event('change', { bubbles: true }));
        }
    }, dateStr);
    // await page.fill('[id="QR~QID118~2"]', dateStr);
    await page.selectOption('[id="QR~QID8#1~1"]', formattedHour);
    await page.selectOption('[id="QR~QID8#2~1"]', formattedMin);
    await page.selectOption('[id="QR~QID8#3~1"]', ampm);
    
    await page.click('#NextButton');
    
    console.log('Filling out survey questions automatically...');
    
    let isFinished = false;
    let couponCode = null;
    
    while (!isFinished) {
        await page.waitForTimeout(1500); // Wait for page to fully load next questions
        
        const pageText = await page.evaluate(() => document.body.innerText);
        
        // Check for Validation code
        // Qualtrics validation code page usually doesn't have a Next button, or it has specific text
        
        // BK codes usually follow the pattern 2-3 letters followed by 4-6 digits (e.g. JH62100)
        let codeMatch = pageText.match(/\b[A-Za-z]{2,3}\d{4,6}\b/);
        
        if (!codeMatch) {
            // Fallback: look for alphanumeric string after "kód"
            const fallbackMatch = pageText.match(/(?:kódja|kódod|kód|code)[^a-z0-9]*([a-z0-9]{5,10})/i);
            if (fallbackMatch && /\d/.test(fallbackMatch[1])) {
                codeMatch = [fallbackMatch[0], fallbackMatch[1]];
            }
        }
                          
        if (codeMatch && (codeMatch[1] || codeMatch[0])) {
            couponCode = codeMatch[1] || codeMatch[0];
            console.log(`\n==========================================`);
            console.log(`SURVEY COMPLETED!`);
            console.log(`COUPON CODE: ${couponCode.toUpperCase()}`);
            console.log(`==========================================\n`);
            isFinished = true;
            break;
        } 
        
        const nextBtn = await page.$('#NextButton');
        if (!nextBtn) {
            console.log('\n==========================================');
            console.log('Reached the end, but could not extract the exact code text.');
            console.log('Please check the browser window for the validation code.');
            console.log('==========================================\n');
            await page.screenshot({ path: 'final.png' });
            const fs = require('fs');
            fs.writeFileSync('final.html', await page.content());
            isFinished = true;
            break;
        }

        // --- Answer Logic Using Playwright ---
        try {
            // Group inputs by name
            const groupsInfo = await page.evaluate(() => {
                const getLabelText = (input) => {
                    let text = '';
                    const labelId = input.getAttribute('aria-labelledby');
                    if (labelId) {
                        const labels = labelId.split(' ').map(id => {
                            const l = document.getElementById(id);
                            return l ? l.innerText : '';
                        });
                        text = labels.join(' ');
                    }
                    if (!text) {
                        const label = document.querySelector(`label[for="${input.id}"]`);
                        if (label) text = label.innerText;
                        else {
                            const parentLabel = input.closest('label');
                            if (parentLabel) text = parentLabel.innerText;
                            else {
                                const container = input.closest('td, th, span, div.MultipleAnswer, div.SingleAnswer');
                                if (container) text = container.innerText;
                            }
                        }
                    }
                    return text.replace(/\s+/g, ' ').trim();
                };

                const inputs = Array.from(document.querySelectorAll('input[type="radio"], input[type="checkbox"]'));
                const groups = {};
                
                inputs.forEach(el => {
                    // For checkboxes, name might be array-like e.g. QR~QID10~1, but we can group by base name
                    let gName = el.name;
                    if (el.type === 'checkbox') {
                        gName = el.name.split('~').slice(0, 2).join('~');
                    }
                    if (!groups[gName]) groups[gName] = [];
                    groups[gName].push({
                        id: el.id,
                        type: el.type,
                        checked: el.checked,
                        text: getLabelText(el)
                    });
                });
                return groups;
            });

            const preferredAnswers = [
                "BURGER KING® mobil app",
                "Kasszapultnál",
                "Nagyon elégedett",
                "Nagyon valószínű",
                "CRISPY CHICKEN®",
                "Nem rendeltem",
                "Csak magamnak",
                "2 alkalommal",
                "Egyéb ok",
                "BURGER KING®",
                "Nem kívánok válaszolni",
                "Nem"
            ];

            for (const name in groupsInfo) {
                const group = groupsInfo[name];
                if (group.some(el => el.checked)) continue; // Already answered

                let selectedId = null;
                // Find best match
                for (const pref of preferredAnswers) {
                    const match = group.find(el => {
                        const txt = el.text.toLowerCase();
                        const p = pref.toLowerCase();
                        if (p === "nem") {
                            return txt === "nem";
                        }
                        return txt.includes(p);
                    });
                    if (match) {
                        selectedId = match.id;
                        break;
                    }
                }
                
                // Fallback to first
                if (!selectedId && group.length > 0) {
                    selectedId = group[0].id;
                }

                if (selectedId) {
                    await page.evaluate((selId) => {
                        const input = document.getElementById(selId);
                        if (!input) return;
                        
                        let targetToClick = document.querySelector(`label[for="${selId}"]`);
                        if (!targetToClick) targetToClick = input.closest('label');
                        if (!targetToClick) targetToClick = input.nextElementSibling; // Sometimes label is next to it
                        if (!targetToClick) targetToClick = input.closest('td, th, div.MultipleAnswer, div.SingleAnswer');
                        if (!targetToClick) targetToClick = input;
                        
                        targetToClick.click();
                        input.checked = true;
                        input.dispatchEvent(new Event('change', { bubbles: true }));
                    }, selectedId).catch(() => {});
                }
            }

            // Textareas are intentionally left empty per user request ("csak kattints a tovább nyílra")

        } catch (e) {
            console.error("Error while answering questions:", e.message);
        }
        
        // Move to next page
        await page.click('#NextButton');
    }
    
    console.log('The browser will remain open so you can view the result.');
    console.log('Press Ctrl+C in the terminal to close the browser and exit the script.');
}

const args = process.argv.slice(2);
if (args.length < 2) {
    console.log('Usage: node index.js <DD/MM/YYYY> <HH:MM> [RestaurantCode]');
    console.log('Example: node index.js 15/05/2026 14:30');
    process.exit(1);
}

const date = args[0];
const time = args[1];
const code = args[2] || '20164';

fillSurvey(date, time, code).catch(err => {
    console.error('An error occurred:', err);
});
